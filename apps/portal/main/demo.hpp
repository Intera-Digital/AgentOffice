#pragma once
#include "agent.hpp"

inline Roster demo_roster() {
    Roster demo = {
        {"1","Ada","working","Writing login tests",0x53cba4,0xa34e37,0xffc796,"bun",true},
        {"2","Finn","waiting","Deploy to staging?",0xf6bc52,0x704133,0xd28b60,"short",false,true},
        {"3","Mika","blocked","Waiting for API access",0xf67968,0x39283e,0xffc796,"bob"},
        {"4","Sol","idle","",0x8daaff,0xe49655,0xa96240,"fluff"},
        {"5","Kit","failed","Build failed",0xb49aff,0x66432e,0xffc796,"short",true},
        {"6","Leo","paused","",0x65bfde,0x463544,0xcd8658,"bun"}
    };
    constexpr int levels[] = {4,1,5,7,8,12};
    for (size_t i=0; i<demo.size(); ++i) demo[i].level = levels[i];
    return demo;
}
