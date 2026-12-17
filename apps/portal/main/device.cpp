#include "agent.hpp"
#include "bsp/esp-bsp.h"
#include "bsp/display.h"
#include "esp_heap_caps.h"

void update_roster(Roster incoming, Link link) {
    if (bsp_display_lock(1000) != ESP_OK) return;
    apply_roster(std::move(incoming),link);
    bsp_display_unlock();
}

extern "C" void app_main() {
    if (!bsp_display_start()) abort();
    ESP_ERROR_CHECK(bsp_display_lock(5000));
    bsp_display_brightness_set(65);
    auto pixels = static_cast<uint16_t*>(heap_caps_calloc(scene_pixels,2,MALLOC_CAP_SPIRAM));
    if (!pixels) abort();
    create_portal(pixels);
    bsp_display_unlock();
    start_network();
}
