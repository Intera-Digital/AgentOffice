#include "demo.hpp"
#include "connection.hpp"
#include "lvgl.h"
#include <SDL.h>
#include <cstdio>
#include <cctype>
#include <cstring>
#include <algorithm>
#include <random>

static int setup_requests = 0;
static bool reset_requested = false;

static void preview_setup() {
    std::random_device random;
    std::uniform_int_distribution<int> digit(0,9);
    std::string key(12,'0');
    for (auto &c:key) c=char('0'+digit(random));
    show_setup("Portal-DEMO",key);
}

void request_setup(bool factory_reset) {
    ++setup_requests;
    reset_requested = factory_reset;
    preview_setup();
}

namespace {
constexpr int side = 466;
alignas(16) uint16_t frame[side*side], scene[scene_pixels];
uint16_t round_screen[side*side];
lv_point_t pointer{233,233};
bool down, dirty;

bool inside(int x, int y) {
    int dx = 2*x+1-side, dy = 2*y+1-side;
    return dx*dx+dy*dy <= side*side;
}

void flush(lv_display_t *display, const lv_area_t *, uint8_t *data) {
    auto src = reinterpret_cast<uint16_t*>(data);
    for (int y=0;y<side;y++) for (int x=0;x<side;x++) {
        int i = y*side+x;
        round_screen[i] = inside(x,y) ? src[i] : 0x2125;
    }
    dirty = true;
    lv_display_flush_ready(display);
}

void swipe(lv_indev_t *input, int direction, bool vertical=false) {
    down = true;
    for (int i=-4;i<=4;i++) {
        pointer = vertical ? lv_point_t{233,233+direction*i*32} : lv_point_t{233+direction*i*32,233};
        lv_indev_read(input);
    }
    down = false;
    lv_indev_read(input);
}

void tap(lv_indev_t *input,int y) {
    lv_refr_now(nullptr);
    pointer={233,y};
    down=true;
    lv_indev_read(input);
    down=false;
    lv_indev_read(input);
    lv_refr_now(nullptr);
}

int check(lv_indev_t *input, const Roster &roster) {
    auto name = lv_obj_get_child(lv_screen_active(),0);
    auto status = lv_obj_get_child(lv_screen_active(),1);
    for (int dir : {-1,1}) {
        for (size_t i=0;i<roster.size();i++) {
            auto index = dir<0 ? i : (roster.size()-i)%roster.size();
            lv_refr_now(nullptr);
            if (roster[index].name != lv_label_get_text(name) || !dirty) return 1;
            auto expected = roster[index].state;
            expected[0] = static_cast<char>(std::toupper(expected[0]));
            if (expected != lv_label_get_text(status)) return 1;
            dirty = false;
            swipe(input,dir);
        }
    }
    if (roster.front().name != lv_label_get_text(name)) return 1;
    swipe(input,-1);
    struct Case { Link failure; const char *message; };
    for (auto [failure,message]:{Case{Link::Wifi,"Wi-Fi disconnected"},Case{Link::Office,"Office unreachable"},
        Case{Link::Password,"Access denied"},Case{Link::Limited,"Too many attempts"},Case{Link::Invalid,"Invalid office response"}}) {
        apply_roster(roster,failure);
        lv_refr_now(nullptr);
        swipe(input,-1);
        if (strcmp(lv_label_get_text(status),message) ||
            !lv_obj_has_flag(name,LV_OBJ_FLAG_HIDDEN) ||
            !strcmp(lv_label_get_text(lv_obj_get_child(lv_screen_active(),2)),roster[1].task.c_str()) ||
            *lv_label_get_text(lv_obj_get_child(lv_screen_active(),3))) return 17;
        apply_roster(roster,Link::Online);
        if (roster[1].name!=lv_label_get_text(name) || lv_obj_has_flag(name,LV_OBJ_FLAG_HIDDEN)) return 18;
    }
    apply_roster({},Link::Online);
    if (strcmp(lv_label_get_text(status),"No agents")) return 19;
    apply_roster(roster,Link::Online);
    Connection example{"Office", "demo-pass", "http://192.168.1.50:4300/", "viewer"};
    if (!example.normalize() || !example.normalize() || example.url!="http://192.168.1.50:4300/api/v1/portal") return 1;
    for (auto url:{"http://localhost:4300","https://user@host","http://","http://host:65536","ftp://host"}) {
        example.url=url;
        if (example.normalize()) return 1;
    }
    auto home = lv_screen_active();
    swipe(input,1,true);
    auto menu = lv_screen_active();
    if (menu==home) return 2;
    tap(input,220);
    auto confirm = lv_screen_active();
    if (confirm==menu || setup_requests) return 3;
    tap(input,275);
    if (lv_screen_active()!=menu || setup_requests) return 4;
    tap(input,324);
    if (lv_screen_active()!=home || setup_requests) return 5;
    apply_roster({},Link::Office);
    swipe(input,1,true);
    lv_refr_now(nullptr);
    swipe(input,-1,true);
    if (lv_screen_active()!=home || setup_requests) return 6;
    swipe(input,1,true);
    tap(input,220);
    tap(input,353);
    if (setup_requests!=1 || !reset_requested) return 7;
    lv_refr_now(nullptr);
    auto step = [] { return std::string(lv_label_get_text(lv_obj_get_child(lv_screen_active(),0))); };
    if (step()!="STEP 1 OF 3") return 8;
    std::string key=lv_label_get_text(lv_obj_get_child(lv_screen_active(),5));
    if (key.size()!=12 || key.find_first_not_of("0123456789")!=std::string::npos) return 16;
    tap(input,380);
    if (step()!="STEP 2 OF 3") return 9;
    tap(input,233);
    if (step()!="STEP 1 OF 3") return 10;
    setup_step(true);
    if (step()!="STEP 2 OF 3") return 11;
    show_connecting();
    auto title=lv_obj_get_child(lv_screen_active(),1);
    apply_roster({},Link::Office);
    if (step()!="STEP 3 OF 3" || strcmp(lv_label_get_text(title),"Connecting...")) return 12;
    apply_roster({},Link::Password);
    if (!strcmp(lv_label_get_text(title),"Done!")) return 13;
    apply_roster(roster,Link::Online);
    if (strcmp(lv_label_get_text(title),"Done!")) return 14;
    SDL_Delay(2050);
    lv_timer_handler();
    if (lv_screen_active()!=home) return 15;
    puts("Verified failure states, recovery, roster, gestures, URLs, reset confirmation, cancellation and QR setup.");
    return 0;
}
// Capture the same agent in each of the six protocol states.
int capture_states(Roster roster, const char *path) {
    constexpr int gap = 24;
    auto sheet = SDL_CreateRGBSurfaceWithFormat(0,3*side+4*gap,2*side+3*gap,16,SDL_PIXELFORMAT_RGB565);
    if (!sheet) return 1;
    SDL_FillRect(sheet,nullptr,0x2125);
    const auto examples = roster;
    int result = 0;
    for (int i=0;i<6;++i) {
        roster.front().state = examples[i].state;
        roster.front().task = examples[i].task;
        apply_roster(roster,Link::Online);
        lv_refr_now(nullptr);
        auto surface = SDL_CreateRGBSurfaceWithFormatFrom(round_screen,side,side,16,side*2,SDL_PIXELFORMAT_RGB565);
        SDL_Rect dest{gap+(i%3)*(side+gap),gap+(i/3)*(side+gap),side,side};
        if (!surface || SDL_BlitSurface(surface,nullptr,sheet,&dest)!=0) result = 1;
        SDL_FreeSurface(surface);
        if (result) break;
    }
    if (!result) result = SDL_SaveBMP(sheet,path);
    SDL_FreeSurface(sheet);
    return result != 0;
}
} // namespace

int main(int argc, char **argv) {
    bool failure = argc==3 && (!strcmp(argv[1],"--wifi") || !strcmp(argv[1],"--office") ||
        !strcmp(argv[1],"--password") || !strcmp(argv[1],"--empty"));
    bool done = argc==3 && !strcmp(argv[1],"--done");
    bool progress = done || (argc==3 && !strcmp(argv[1],"--connecting"));
    bool page = argc>=2 && !strcmp(argv[1],"--setup-page");
    bool setup = page || (argc>=2 && !strcmp(argv[1],"--setup"));
    bool test = argc==2 && !strcmp(argv[1],"--test");
    bool confirm = argc==3 && !strcmp(argv[1],"--confirm");
    bool settings = confirm || (argc==3 && !strcmp(argv[1],"--settings"));
    bool snapshot = argc==3 && (failure || progress || settings || setup || !strcmp(argv[1],"--snapshot"));
    bool states = argc==3 && !strcmp(argv[1],"--states");
    if (SDL_Init((test || snapshot || states) ? SDL_INIT_TIMER : SDL_INIT_VIDEO) != 0) {
        fprintf(stderr,"%s\n",SDL_GetError());
        return 1;
    }
    lv_init();
    lv_tick_set_cb(SDL_GetTicks);
    auto display = lv_display_create(side,side);
    lv_display_set_color_format(display,LV_COLOR_FORMAT_RGB565);
    lv_display_set_buffers(display,frame,nullptr,sizeof(frame),LV_DISPLAY_RENDER_MODE_FULL);
    lv_display_set_flush_cb(display,flush);
    auto input = lv_indev_create();
    lv_indev_set_type(input,LV_INDEV_TYPE_POINTER);
    lv_indev_set_read_cb(input,[](lv_indev_t*,lv_indev_data_t *data) {
        data->point = pointer;
        data->state = down ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_RELEASED;
    });
    lv_indev_set_mode(input,LV_INDEV_MODE_EVENT);
    create_portal(scene);
    auto roster = demo_roster();
    apply_roster(roster,Link::Online);
    if (failure) apply_roster({},!strcmp(argv[1],"--wifi") ? Link::Wifi :
        !strcmp(argv[1],"--office") ? Link::Office : !strcmp(argv[1],"--password") ? Link::Password : Link::Online);
    if (setup) preview_setup();
    if (page) setup_step(true);
    if (progress) show_connecting();
    if (done) apply_roster(roster,Link::Online);
    if (test) return check(input,roster);
    if (states) return capture_states(roster,argv[2]);
    if (settings) {
        lv_refr_now(nullptr);
        swipe(input,1,true);
        if (confirm) tap(input,220);
    }
    if (snapshot) {
        lv_refr_now(nullptr);
        auto surface = SDL_CreateRGBSurfaceWithFormatFrom(round_screen,side,side,16,side*2,SDL_PIXELFORMAT_RGB565);
        if (!surface) return 1;
        int result = SDL_SaveBMP(surface,argv[2]);
        SDL_FreeSurface(surface);
        return result != 0;
    }

    auto window = SDL_CreateWindow(setup ? "Portal setup preview (no Wi-Fi)" : "Agent Office Portal",SDL_WINDOWPOS_CENTERED,
        SDL_WINDOWPOS_CENTERED,side,side,0);
    auto renderer = window ? SDL_CreateRenderer(window,-1,0) : nullptr;
    auto texture = renderer ? SDL_CreateTexture(renderer,SDL_PIXELFORMAT_RGB565,
        SDL_TEXTUREACCESS_STREAMING,side,side) : nullptr;
    if (!texture) {
        fprintf(stderr,"%s\n",SDL_GetError());
        return 1;
    }
    bool running = true;
    Link simulated = Link::Online;
    while (running) {
        SDL_Event e;
        while (SDL_PollEvent(&e)) {
            if (e.type==SDL_QUIT) running=false;
            if (e.type==SDL_MOUSEBUTTONDOWN && inside(e.button.x,e.button.y)) {
                down=true;
                pointer={e.button.x,e.button.y};
                lv_indev_read(input);
            } else if (e.type==SDL_MOUSEMOTION && down) {
                pointer={std::clamp(e.motion.x,0,side-1),std::clamp(e.motion.y,0,side-1)};
                lv_indev_read(input);
            } else if (e.type==SDL_MOUSEBUTTONUP && down) {
                down=false;
                lv_indev_read(input);
            } else if (e.type==SDL_KEYDOWN && !e.key.repeat) {
                switch (e.key.keysym.sym) {
                    case SDLK_ESCAPE: running=false; break;
                    case SDLK_DOWN: swipe(input,1,true); break;
                    case SDLK_UP: swipe(input,-1,true); break;
                    case SDLK_LEFT: swipe(input,1); break;
                    case SDLK_RIGHT: swipe(input,-1); break;
                    case SDLK_w:
                    case SDLK_p:
                    case SDLK_o: {
                        auto failure = e.key.keysym.sym==SDLK_w ? Link::Wifi :
                                       e.key.keysym.sym==SDLK_p ? Link::Password : Link::Office;
                        simulated = simulated==failure ? Link::Online : failure;
                        apply_roster(roster,simulated);
                        break;
                    }
                    case SDLK_SPACE:
                        if (advance_setup_preview()) break;
                        for (auto &a:roster) {
                            if (a.state=="working") { a.state="idle"; a.task=""; }
                            else if (a.state=="idle") { a.state="waiting"; a.task="Review changes?"; }
                            else { a.state="working"; a.task="Running tests"; }
                        }
                        simulated=Link::Online;
                        apply_roster(roster,Link::Online);
                        break;
                }
            }
        }
        lv_timer_handler();
        if (dirty) {
            SDL_UpdateTexture(texture,nullptr,round_screen,side*2);
            SDL_RenderCopy(renderer,texture,nullptr,nullptr);
            SDL_RenderPresent(renderer);
            dirty=false;
        }
        SDL_Delay(5);
    }
    SDL_DestroyTexture(texture);
    SDL_DestroyRenderer(renderer);
    SDL_DestroyWindow(window);
    SDL_Quit();
}
