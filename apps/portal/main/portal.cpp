#include "sprites.generated.hpp"
#include "lvgl.h"
#include <algorithm>
#include <cstring>

namespace {
void progress_result(Link result);
Roster agents;
size_t current = 0;
lv_obj_t *name_label, *state_label, *task_label, *page, *scene;
uint16_t *pixels;
unsigned tick = 0;
Link connection = Link::Connecting;
std::string selected_id;
lv_obj_t *edit;
uint32_t last_update;

constexpr int scale = 4, width = sprites::width*scale, height = sprites::height*scale;

// Logical 60 x 62 pixel scene. Keep the fixed labels outside the animation buffer.
void box(int x, int y, int w, int h, uint32_t rgb) {
    uint16_t color = lv_color_to_u16(lv_color_hex(rgb));
    for (int row = y*scale; row < (y+h)*scale; ++row)
        std::fill_n(pixels + row*width + x*scale, w*scale, color);
}

void draw() {
    static const Agent empty{};
    const auto &a = agents.empty() ? empty : agents[current];
    bool asleep = a.state == "idle" || a.state == "paused";
    int bob = asleep ? (tick/7)%2 : 0;
    std::fill_n(pixels,scene_pixels,0);
    sprites::workstation(a,tick,[](int x,int y,uint32_t color) {
        if (x>=0 && x<sprites::width && y>=0 && y<sprites::height) box(x,y,1,1,color);
    },agents.empty());
    if (asleep) {
        int z = 5-bob;
        box(26,z,4,1,0xb7cff9); box(28,z+1,1,1,0xb7cff9);
        box(27,z+2,1,1,0xb7cff9); box(26,z+3,4,1,0xb7cff9);
    }
    lv_obj_invalidate(scene);
}

struct Notice { const char *title, *hint; };
Notice notice(Link state) {
    switch (state) {
        case Link::Wifi: return {"Wi-Fi disconnected","Reconnecting to Wi-Fi..."};
        case Link::Office: return {"Office unreachable","Retrying the server..."};
        case Link::Password: return {"Access denied","Check the viewer password"};
        case Link::Limited: return {"Too many attempts","Retrying in a minute"};
        case Link::Invalid: return {"Invalid office response","Check the server URL"};
        case Link::Connecting: return {"Connecting...","Checking the connection"};
        case Link::Online: return {"No agents","Connected to Agent Office"};
    }
    return {"Offline","Retrying..."};
}

void refresh() {
    const bool vacant = agents.empty();
    const bool error = connection!=Link::Connecting && connection!=Link::Online;
    lv_obj_set_flag(name_label,LV_OBJ_FLAG_HIDDEN,vacant);
    lv_obj_set_flag(edit,LV_OBJ_FLAG_HIDDEN,!error);
    lv_obj_align(scene,LV_ALIGN_TOP_MID,0,vacant ? 20 : 78);
    lv_obj_align(state_label,LV_ALIGN_TOP_MID,0,vacant ? 280 : 334);
    lv_obj_align(task_label,LV_ALIGN_TOP_MID,0,vacant ? 319 : 373);
    lv_obj_set_width(task_label,vacant ? 370 : 294);
    lv_obj_set_style_text_color(task_label,lv_color_hex(vacant ? 0xb5c0cf : 0xffffff),0);
    if (vacant) {
        auto message = notice(connection);
        lv_label_set_text(name_label,"Agent Office");
        lv_label_set_text(state_label,message.title);
        lv_obj_set_style_text_color(state_label,lv_color_hex(error ? 0xffae75 : 0x76e9ac),0);
        lv_label_set_text(task_label,message.hint);
        lv_label_set_text(page,"");
        draw();
        return;
    }
    const auto &a = agents[current];
    lv_label_set_text(name_label,a.name.c_str());
    lv_label_set_text(task_label,a.task.c_str());
    lv_label_set_text_fmt(page,"%u / %u",unsigned(current+1),unsigned(agents.size()));
    struct Status { const char *key, *title; uint32_t color; };
    static constexpr Status states[] = {
        {"working","Working",0x76e9ac},{"idle","Idle",0x9cbbff},
        {"waiting","Waiting",0xffcf65},{"blocked","Blocked",0xff985f},
        {"failed","Failed",0xff726c},{"paused","Paused",0xb0b6c3}
    };
    for (auto s : states) if (s.key == a.state) {
        lv_label_set_text(state_label,s.title);
        lv_obj_set_style_text_color(state_label,lv_color_hex(s.color),0);
    }
    draw();
}

lv_obj_t *label(int y, int w, const lv_font_t *font) {
    auto obj = lv_label_create(lv_screen_active());
    lv_obj_set_width(obj,w);
    lv_obj_set_style_text_align(obj,LV_TEXT_ALIGN_CENTER,0);
    lv_obj_set_style_text_font(obj,font,0);
    lv_label_set_long_mode(obj,LV_LABEL_LONG_MODE_DOTS);
    lv_obj_set_height(obj,font->line_height+2);
    lv_obj_align(obj,LV_ALIGN_TOP_MID,0,y);
    return obj;
}

lv_obj_t *home, *settings, *confirmation;

lv_obj_t *button(int y, const char *text, uint32_t bg, uint32_t fg, lv_event_cb_t action) {
    auto btn = lv_button_create(lv_screen_active());
    lv_obj_set_size(btn,280,62);
    lv_obj_align(btn,LV_ALIGN_TOP_MID,0,y);
    lv_obj_set_style_bg_color(btn,lv_color_hex(bg),0);
    lv_obj_set_style_shadow_width(btn,0,0);
    lv_obj_set_style_radius(btn,14,0);
    lv_obj_add_flag(btn,LV_OBJ_FLAG_GESTURE_BUBBLE);
    auto caption = lv_label_create(btn);
    lv_label_set_text(caption,text);
    lv_obj_set_style_text_font(caption,&lv_font_montserrat_20,0);
    lv_obj_set_style_text_color(caption,lv_color_hex(fg),0);
    lv_obj_center(caption);
    lv_obj_add_event_cb(btn,action,LV_EVENT_CLICKED,nullptr);
    return btn;
}

void menu_screen(lv_obj_t *&screen, const char *heading) {
    screen = lv_obj_create(nullptr);
    lv_obj_set_style_bg_color(screen,lv_color_black(),0);
    lv_obj_set_style_text_color(screen,lv_color_white(),0);
    lv_obj_remove_flag(screen,LV_OBJ_FLAG_SCROLLABLE);
    lv_screen_load(screen);
    lv_label_set_text(label(69,340,&lv_font_montserrat_32),heading);
    lv_obj_add_event_cb(screen,[](lv_event_t*) {
        auto input = lv_indev_active();
        if (lv_indev_get_gesture_dir(input)!=LV_DIR_TOP) return;
        lv_indev_wait_release(input);
        lv_screen_load(lv_screen_active()==settings ? home : settings);
    },LV_EVENT_GESTURE,nullptr);
}

void open_settings() {
    if (settings) { lv_screen_load(settings); return; }
    menu_screen(settings,"Settings");
    button(189,"Factory Reset",0x321d1f,0xff9289,[](lv_event_t*) {
        if (confirmation) { lv_screen_load(confirmation); return; }
        menu_screen(confirmation,"Factory Reset?");
        lv_label_set_text(label(133,390,&lv_font_montserrat_20),"Forget Wi-Fi, server URL");
        lv_label_set_text(label(161,390,&lv_font_montserrat_20),"and viewer password?");
        lv_label_set_text(label(199,400,&lv_font_montserrat_16),"The Portal will restart in setup.");
        button(244,"Cancel",0x242a32,0xffffff,[](lv_event_t*) { lv_screen_load(settings); });
        button(322,"Reset Portal",0xff8177,0x270f0d,[](lv_event_t*) { request_setup(true); });
    });
    button(279,"Back",0x242a32,0xffffff,[](lv_event_t*) { lv_screen_load(home); });
}
} // namespace

void apply_roster(Roster incoming, Link result) {
    last_update = lv_tick_get();
    if (!agents.empty()) selected_id=agents[current].id;
    current=0;
    if (result==Link::Online) {
        agents.swap(incoming);
        for (size_t i=0;i<agents.size();++i) {
            if (agents[i].id==selected_id) { current=i; break; }
        }
    } else {
        agents.clear();
    }
    connection=result;
    progress_result(result);
    refresh();
}

void create_portal(uint16_t *buffer) {
    pixels = buffer;
    home = lv_screen_active();
    auto screen = lv_screen_active();
    lv_obj_set_style_bg_color(screen,lv_color_black(),0);
    lv_obj_set_style_text_color(screen,lv_color_white(),0);
    lv_obj_remove_flag(screen,LV_OBJ_FLAG_SCROLLABLE);
    name_label = label(34,240,&lv_font_montserrat_32);
    state_label = label(334,332,&lv_font_montserrat_26);
    task_label = label(373,294,&lv_font_montserrat_20);
    page = label(408,170,&lv_font_montserrat_18);
    lv_obj_set_style_text_color(page,lv_color_hex(0x939faf),0);
    scene = lv_canvas_create(screen);
    static_assert(width*height == scene_pixels);
    lv_canvas_set_buffer(scene,pixels,width,height,LV_COLOR_FORMAT_RGB565);
    lv_obj_align(scene,LV_ALIGN_TOP_MID,0,78);
    lv_obj_add_event_cb(screen,[](lv_event_t*) {
        auto input = lv_indev_active();
        auto dir = lv_indev_get_gesture_dir(input);
        if (dir==LV_DIR_BOTTOM) {
            lv_indev_wait_release(input);
            open_settings();
            return;
        }
        if (agents.empty()) return;
        if (dir!=LV_DIR_LEFT && dir!=LV_DIR_RIGHT) return;
        lv_indev_wait_release(input);
        current = (current + (dir==LV_DIR_LEFT ? 1 : agents.size()-1)) % agents.size();
        refresh();
    },LV_EVENT_GESTURE,nullptr);
    edit=button(358,"Edit connection",0x242a32,0xffffff,[](lv_event_t*) { request_setup(false); });
    lv_obj_set_size(edit,218,52);
    last_update=lv_tick_get();
    refresh();
    lv_timer_create([](lv_timer_t*) {
#ifdef ESP_PLATFORM
        // A stalled HTTP task must not leave an old roster on screen.
        if ((connection==Link::Online || connection==Link::Connecting) && lv_tick_elaps(last_update)>12000)
            apply_roster({},Link::Office);
#endif
        if (lv_screen_active()!=home || agents.empty()) return;
        tick++;
        draw();
    },150,nullptr);
}

namespace {
lv_obj_t *join_screen, *scan_screen, *progress_screen, *progress_title, *progress_hint;
bool connecting = false;


lv_obj_t *step_screen(int number) {
    auto screen = lv_obj_create(nullptr);
    lv_obj_set_style_bg_color(screen,lv_color_black(),0);
    lv_obj_set_style_text_color(screen,lv_color_white(),0);
    lv_obj_remove_flag(screen,LV_OBJ_FLAG_SCROLLABLE);
    lv_screen_load(screen);
    auto step = label(40,220,&lv_font_montserrat_16);
    lv_label_set_text_fmt(step,"STEP %d OF 3",number);
    lv_obj_set_style_text_color(step,lv_color_hex(0x76e9ac),0);
    return screen;
}

void caption(int y,const char *text) {
    auto line = label(y,340,&lv_font_montserrat_18);
    lv_label_set_text(line,text);
    lv_obj_set_style_text_color(line,lv_color_hex(0xb5c0cf),0);
}

void progress_result(Link result) {
    if (!connecting) {
        if (result!=Link::Online && lv_screen_active()==progress_screen) lv_screen_load(home);
        return;
    }
    if (result!=Link::Online) {
        if (lv_screen_active()==progress_screen &&
            (result==Link::Password || result==Link::Limited || result==Link::Invalid)) lv_screen_load(home);
        return;
    }
    if (lv_screen_active()!=progress_screen && lv_screen_active()!=home) {
        connecting=false;
        return;
    }
    lv_screen_load(progress_screen);
    connecting=false;
    lv_label_set_text(progress_title,"Done!");
    lv_obj_set_style_text_color(progress_title,lv_color_hex(0x76e9ac),0);
    lv_label_set_text(progress_hint,"Connected to Agent Office");
    auto finish = lv_timer_create([](lv_timer_t*) {
        if (lv_screen_active()==progress_screen) lv_screen_load(home);
    },2000,nullptr);
    lv_timer_set_repeat_count(finish,1);
}
}

void setup_step(bool joined) {
    if (lv_screen_active()==join_screen || lv_screen_active()==scan_screen)
        lv_screen_load(joined ? scan_screen : join_screen);
}

void show_setup(const std::string &ssid, const std::string &key) {
    connecting=false;
    join_screen=step_screen(1);
    lv_label_set_text(label(75,350,&lv_font_montserrat_26),"Connect to Wi-Fi");
    caption(131,"Network");
    lv_label_set_text(label(156,390,&lv_font_montserrat_32),ssid.c_str());
    caption(221,"Password");
    lv_label_set_text(label(246,390,&lv_font_montserrat_32),key.c_str());
    caption(320,"Join this network on your phone");
    auto next = button(350,"Next",0x242a32,0xffffff,[](lv_event_t*) { setup_step(true); });
    lv_obj_set_width(next,194);

    scan_screen=step_screen(2);
    lv_label_set_text(label(66,320,&lv_font_montserrat_26),"Scan to set up");
    auto qr = lv_qrcode_create(scan_screen);
    lv_qrcode_set_size(qr,224);
    lv_obj_set_style_outline_width(qr,12,0);
    lv_obj_set_style_outline_color(qr,lv_color_white(),0);
    lv_qrcode_set_quiet_zone(qr,true);
    lv_obj_align(qr,LV_ALIGN_TOP_MID,0,119);
    lv_qrcode_set_data(qr,"http://192.168.4.1/");
    lv_obj_remove_flag(qr,LV_OBJ_FLAG_CLICKABLE);
    caption(368,"http://192.168.4.1/");
    caption(397,"Tap to go back");
    lv_obj_add_event_cb(scan_screen,[](lv_event_t*) { setup_step(false); },LV_EVENT_CLICKED,nullptr);
    lv_screen_load(join_screen);
}

void show_connecting() {
    connecting=true;
    auto deadline=lv_timer_create([](lv_timer_t*) {
        if (connecting && lv_screen_active()==progress_screen) {
            if (connection==Link::Connecting) apply_roster({},Link::Office);
            lv_screen_load(home);
        }
    },12000,nullptr);
    lv_timer_set_repeat_count(deadline,1);
    progress_screen=step_screen(3);
    progress_title=label(180,420,&lv_font_montserrat_32);
    lv_label_set_text(progress_title,"Connecting...");
    progress_hint=label(241,410,&lv_font_montserrat_20);
    lv_obj_set_style_text_color(progress_hint,lv_color_hex(0xb5c0cf),0);
    lv_label_set_text(progress_hint,"Checking Wi-Fi and Agent Office");
}

#ifndef ESP_PLATFORM
bool advance_setup_preview() {
    if (lv_screen_active()==join_screen) { setup_step(true); return true; }
    if (lv_screen_active()==progress_screen) return true;
    if (lv_screen_active()!=scan_screen) return false;
    show_connecting();
    auto mock = lv_timer_create([](lv_timer_t*) { progress_result(Link::Online); },1800,nullptr);
    lv_timer_set_repeat_count(mock,1);
    return true;
}
#endif
