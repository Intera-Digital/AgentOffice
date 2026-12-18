#pragma once
#include <string>
#include <vector>
#include <cstdint>

struct Agent {
    std::string id, name, state, task;
    uint32_t shirt, hair, skin;
    std::string style;
    bool glasses = false, beard = false;
    uint32_t skin2 = (skin & 0xfcfcfc) / 4 * 3;
    uint32_t hair2 = (hair & 0xfcfcfc) / 4 * 3;
    uint32_t shirt2 = (shirt & 0xfcfcfc) / 4 * 3;
    uint32_t pants = 0x34445d, hat = shirt;
    int level = 1;
};
using Roster = std::vector<Agent>;
enum class Link { Connecting, Online, Wifi, Office, Password, Limited, Invalid };
void update_roster(Roster incoming, Link link);
void start_network();

// Both functions run on the LVGL thread or under its display lock.
constexpr int scene_pixels = 240 * 248;
void create_portal(uint16_t *buffer);
void apply_roster(Roster incoming, Link link);
void show_setup(const std::string &ssid, const std::string &key);
void setup_step(bool joined);
void request_setup(bool factory_reset);
void show_connecting();
#ifndef ESP_PLATFORM
bool advance_setup_preview();
#endif
