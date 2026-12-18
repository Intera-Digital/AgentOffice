#include "connection.hpp"
#include "agent.hpp"
#include "esp_wifi.h"
#include "esp_netif_sntp.h"
#include "esp_http_client.h"
#include "esp_crt_bundle.h"
#include "nvs_flash.h"
#include "cJSON.h"
#include <cstring>
#include <atomic>
#include "bsp/esp-bsp.h"

// Odd generations have a station IP. A disconnect invalidates in-flight responses.
static std::atomic<unsigned> generation{0};

#include "settings.h"
#ifndef PORTAL_SSID
#define PORTAL_SSID ""
#define PORTAL_WIFI_KEY ""
#define PORTAL_PASSWORD ""
#define PORTAL_URL ""
#endif

static Connection connection{PORTAL_SSID,PORTAL_WIFI_KEY,PORTAL_URL,PORTAL_PASSWORD};

static const char *field(cJSON *obj, const char *key) {
    auto value = cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(obj, key));
    return value ? value : "";
}

static bool decode(const std::string &body, Roster &out) {
    cJSON *root = cJSON_Parse(body.c_str());
    auto agents = cJSON_GetObjectItem(root, "agents");
    bool valid = cJSON_IsArray(agents);
    cJSON *item;
    cJSON_ArrayForEach(item, agents) {
        auto look = cJSON_GetObjectItem(item, "look");
        const auto state = std::string(field(item,"state"));
        if ((state!="working" && state!="waiting" && state!="idle" && state!="paused" &&
             state!="failed" && state!="blocked") || !*field(item,"name") || !*field(item,"id") || !cJSON_IsObject(look) || out.size() >= 128) {
            valid = false;
            break;
        }
        auto color = [&](const char *key) -> uint32_t {
            auto s = field(look,key);
            return *s == '#' ? strtoul(s+1,nullptr,16) : 0xaaaaaa;
        };
        auto level = cJSON_GetObjectItem(item,"level");
        out.push_back({field(item,"id"), field(item,"name"), field(item,"state"), field(item,"task"),
            color("shirt"), color("hair"), color("skin"), field(look,"style"),
            bool(cJSON_IsTrue(cJSON_GetObjectItem(look,"glasses"))),
            bool(cJSON_IsTrue(cJSON_GetObjectItem(look,"beard"))),
            color("skin2"), color("hair2"), color("shirt2"), color("pants"), color("hat"),
            level ? level->valueint : 1});
    }
    cJSON_Delete(root);
    return valid;
}

static esp_err_t receive(esp_http_client_event_t *event) {
    if (event->event_id == HTTP_EVENT_ON_DATA) {
        auto &body = *static_cast<std::string *>(event->user_data);
        if (body.size() + event->data_len <= 256*1024) body.append((char*)event->data, event->data_len);
        else return ESP_FAIL;
    }
    return ESP_OK;
}

static void poll(void *) {
    for (;;) {
        unsigned request = generation.load();
        if (!(request&1)) {
            vTaskDelay(pdMS_TO_TICKS(250));
            continue;
        }
        const auto started=lv_tick_get();
        std::string body;
        Roster agents;
        esp_http_client_config_t config{};
        config.url = connection.url.c_str();
        config.crt_bundle_attach = esp_crt_bundle_attach;
        config.timeout_ms = 5000;
        config.disable_auto_redirect = true;
        config.event_handler = receive;
        config.user_data = &body;
        auto client = esp_http_client_init(&config);
        int status = 0;
        if (client) {
            if (!connection.password.empty()) esp_http_client_set_header(client,"Authorization",("Bearer "+connection.password).c_str());
            if (esp_http_client_perform(client) == ESP_OK) status = esp_http_client_get_status_code(client);
            esp_http_client_cleanup(client);
        }
        Link result = Link::Office;
        if (status==200) result=decode(body,agents) ? Link::Online : Link::Invalid;
        else if (status==401 || status==403) result=Link::Password;
        else if (status==429) result=Link::Limited;
        else if (status>=300 && status<500) result=Link::Invalid;
        if (generation.load()!=request) continue;
        if (lv_tick_elaps(started)>12000) result=Link::Office;
        update_roster(std::move(agents),result);
        const int wait = result==Link::Password || result==Link::Limited ? 60 : 3;
        for (int i=0;i<wait*4 && generation.load()==request;++i)
            vTaskDelay(pdMS_TO_TICKS(250));
    }
}

void start_network() {
    ESP_ERROR_CHECK(nvs_flash_init());
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&init));
    ESP_ERROR_CHECK(esp_wifi_set_storage(WIFI_STORAGE_RAM));
    if (!load_connection(connection)) return;
    esp_netif_create_default_wifi_sta();
    wifi_config_t wifi{};
    memcpy(wifi.sta.ssid,connection.ssid.data(),connection.ssid.size());
    memcpy(wifi.sta.password,connection.key.data(),connection.key.size());
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT,WIFI_EVENT_STA_DISCONNECTED,
        [](void*,esp_event_base_t,int32_t,void*) {
            generation.fetch_add((generation.load()&1) ? 1 : 2);
            esp_wifi_connect();
        },nullptr));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT,IP_EVENT_STA_GOT_IP,
        [](void*,esp_event_base_t,int32_t,void*) { generation.fetch_or(1); },nullptr));
    ESP_ERROR_CHECK(bsp_display_lock(5000));
    lv_timer_create([](lv_timer_t*) {
        static const auto start=lv_tick_get();
        static bool had_ip=false;
        static bool reported=false;
        const auto now=generation.load();
        if (now&1) { had_ip=true; reported=false; return; }
        if (!had_ip && lv_tick_elaps(start)<10000) return;
        if (!reported) {
            apply_roster({},Link::Wifi);
            reported=true;
        }
    },250,nullptr);
    bsp_display_unlock();
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA,&wifi));
    ESP_ERROR_CHECK(esp_wifi_start());
    if (connection.url.rfind("https://",0)==0) {
        esp_sntp_config_t time_config = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
        ESP_ERROR_CHECK(esp_netif_sntp_init(&time_config));
    }
    ESP_ERROR_CHECK(esp_wifi_connect());
    xTaskCreate(poll,"portal",8192,nullptr,4,nullptr);
}
