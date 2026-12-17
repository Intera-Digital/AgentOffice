#include "agent.hpp"
#include "connection.hpp"
#include "bsp/esp-bsp.h"
#include "esp_wifi.h"
#include "esp_http_server.h"
#include "esp_random.h"
#include "esp_system.h"
#include "nvs.h"
#include "cJSON.h"
#include <cstring>

extern const char setup_page[] asm("_binary_setup_html_start");
static nvs_handle_t storage;
static bool configured;

static bool parse(const std::string &body, Connection &out) {
    if (body.find("\\u0000")!=std::string::npos) return false;
    auto json = cJSON_Parse(body.c_str());
    auto get = [&](const char *key) { return cJSON_GetStringValue(cJSON_GetObjectItemCaseSensitive(json,key)); };
    bool valid = get("ssid") && get("key") && get("url") && get("password");
    if (valid) {
        out = {get("ssid"),get("key"),get("url"),get("password")};
        valid = out.normalize();
    }
    cJSON_Delete(json);
    return valid;
}

static esp_err_t save(httpd_req_t *req) {
    char marker[4]{}, host[32]{};
    if (httpd_req_get_hdr_value_str(req,"X-Portal-Setup",marker,sizeof marker)!=ESP_OK ||
        strcmp(marker,"1") || httpd_req_get_hdr_value_str(req,"Host",host,sizeof host)!=ESP_OK ||
        (strcmp(host,"192.168.4.1") && strcmp(host,"192.168.4.1:80")) || req->content_len>2048)
        return httpd_resp_send_err(req,HTTPD_400_BAD_REQUEST,"Invalid setup request.");
    std::string body(req->content_len,'\0');
    for (size_t offset=0;offset<body.size();) {
        int n = httpd_req_recv(req,body.data()+offset,body.size()-offset);
        if (n<=0) return ESP_FAIL;
        offset+=n;
    }
    Connection candidate;
    if (!parse(body,candidate)) return httpd_resp_send_err(req,HTTPD_400_BAD_REQUEST,
        "Check the Wi-Fi name, password and server URL. Use a reachable LAN address or HTTPS hostname.");
    if (nvs_set_str(storage,"connection",body.c_str())!=ESP_OK ||
        nvs_set_u8(storage,"verify",1)!=ESP_OK || nvs_commit(storage)!=ESP_OK)
        return httpd_resp_send_err(req,HTTPD_500_INTERNAL_SERVER_ERROR,"Unable to save settings.");
    if (bsp_display_lock(1000)==ESP_OK) {
        show_connecting();
        bsp_display_unlock();
    }
    httpd_resp_sendstr(req,"Saved. Reconnect your phone to Wi-Fi. Check the Portal for connection status.");
    vTaskDelay(pdMS_TO_TICKS(1000));
    esp_restart();
}

static void start_setup() {
    esp_netif_create_default_wifi_ap();
    wifi_config_t ap{};
    // Get RF entropy without advertising an unconfigured access point.
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_start());
    char name[24], key[13]{};
    snprintf(name,sizeof name,"Portal-%04X",unsigned(esp_random()&0xffff));
    // Reject the incomplete top bucket so every decimal digit is equally likely.
    for (int i=0;i<12;++i) {
        uint32_t r;
        do { r=esp_random(); } while (r>=4294967290U);
        key[i]=char('0'+r%10);
    }
    ESP_ERROR_CHECK(esp_wifi_stop());
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_AP));
    strcpy((char*)ap.ap.ssid,name);
    strcpy((char*)ap.ap.password,key);
    ap.ap.authmode=WIFI_AUTH_WPA2_PSK;
    ap.ap.max_connection=1;
    ap.ap.channel=1;
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_AP,&ap));
    ESP_ERROR_CHECK(esp_wifi_start());
    httpd_handle_t server;
    httpd_config_t cfg = HTTPD_DEFAULT_CONFIG();
    cfg.stack_size=8192;
    cfg.lru_purge_enable=true;
    ESP_ERROR_CHECK(httpd_start(&server,&cfg));
    httpd_uri_t page{};
    page.uri="/";
    page.method=HTTP_GET;
    page.handler=[](httpd_req_t *req) {
        httpd_resp_set_hdr(req,"Cache-Control","no-store");
        httpd_resp_set_hdr(req,"X-Frame-Options","DENY");
        return httpd_resp_sendstr(req,setup_page);
    };
    ESP_ERROR_CHECK(httpd_register_uri_handler(server,&page));
    page.uri="/save";
    page.method=HTTP_POST;
    page.handler=save;
    ESP_ERROR_CHECK(httpd_register_uri_handler(server,&page));
    ESP_ERROR_CHECK(bsp_display_lock(5000));
    show_setup(name,key);
    bsp_display_unlock();
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT,IP_EVENT_AP_STAIPASSIGNED,
        [](void*,esp_event_base_t,int32_t,void*) {
            if (bsp_display_lock(1000)==ESP_OK) {
                lv_async_call([](void*) { setup_step(true); },nullptr);
                bsp_display_unlock();
            }
        },nullptr));
    if (configured) {
        xTaskCreate([](void*) {
            vTaskDelay(pdMS_TO_TICKS(600000));
            esp_restart();
        },"setup-timeout",2048,nullptr,2,nullptr);
    }
}

bool load_connection(Connection &connection) {
    ESP_ERROR_CHECK(nvs_open("portal",NVS_READWRITE,&storage));
    size_t size=0;
    if (nvs_get_str(storage,"connection",nullptr,&size)==ESP_OK && size>0 && size<=2049) {
        std::string body(size,'\0');
        if (nvs_get_str(storage,"connection",body.data(),&size)==ESP_OK)
            configured=parse(body,connection);
    } else if (!connection.ssid.empty()) configured=connection.normalize();
    uint8_t requested=0;
    nvs_get_u8(storage,"setup",&requested);
    if (requested) {
        ESP_ERROR_CHECK(nvs_erase_key(storage,"setup"));
        ESP_ERROR_CHECK(nvs_commit(storage));
    }
    uint8_t verify=0;
    if (nvs_get_u8(storage,"verify",&verify)==ESP_OK) {
        ESP_ERROR_CHECK(nvs_erase_key(storage,"verify"));
        ESP_ERROR_CHECK(nvs_commit(storage));
    }
    if (!configured || requested) {
        start_setup();
        return false;
    }
    if (verify) {
        ESP_ERROR_CHECK(bsp_display_lock(5000));
        show_connecting();
        bsp_display_unlock();
    }
    return true;
}

void request_setup(bool factory_reset) {
    if (!storage) return;
    // An empty connection explicitly overrides any legacy settings.h fallback
    // on future boots. A normal setup request keeps the existing credentials.
    auto result = factory_reset ? nvs_set_str(storage,"connection","")
                                : nvs_set_u8(storage,"setup",1);
    if (result==ESP_OK && nvs_commit(storage)==ESP_OK) esp_restart();
    else {
        auto error = lv_label_create(lv_screen_active());
        lv_label_set_text(error,"Storage error");
        lv_obj_align(error,LV_ALIGN_TOP_MID,0,42);
    }
}
