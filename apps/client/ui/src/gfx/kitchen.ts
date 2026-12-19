import { installed, type Environment } from "@agent-office/protocol";
import { box, faceX, faceY, sprite, top, type Ctx } from "./iso.ts";

const cream = "#fff3d9", steel = "#9db6ba", ink = "#273c4a", jade = "#498982";
const cans = ["#ef674b","#fac852","#6fcfbb","#e47795"];

export function drinks(c: Ctx) {
  box(c,0,0,0,1.3,.9,43,cream,jade,"#366666");
  faceY(c,.9,.1,1.2,4,36,ink);
  faceY(c,.9,.18,1.12,38,41,"#fbcc65");
  for (let i=0;i<3;i++) {
    const z=6+i*10;
    faceY(c,.9,.13,1.17,z,z+1,steel);
    cans.forEach((colour,j) => {
      const x=.18+j*.25;
      faceY(c,.9,x,x+.17,z+1,z+7,colour);
      faceY(c,.9,x,x+.17,z+6,z+7,cream);
    });
  }
  faceY(c,.9,.16,.25,6,35,"#ffffff50");
}

export function fridge(c: Ctx) {
  box(c,0,0,0,.9,1.3,44,"#fffdf2",steel,"#dbe6de");
  faceX(c,.9,0,1.3,28,30,"#678293");
  for (const z of [15,32]) faceX(c,.9,1,1.12,z,z+9,ink);
  faceX(c,.9,.22,.48,19,24,"#ffbc56");
  faceX(c,.9,.33,.63,34,38,"#e86e61");
}

export function microwave(c: Ctx) {
  box(c,0,0,0,.9,1.3,16,cream,"#356c67",jade);
  box(c,0,0,16,.9,1.3,2,cream,steel,cream);
  box(c,.04,.06,18,.72,1.18,14,"#f4f4e7",steel,"#d5e3db");
  faceX(c,.76,.36,1.16,20,30,ink);
  faceX(c,.76,.46,1.06,21,26,"#4a6471");
  faceX(c,.76,.12,.29,27,30,"#519a71");
  faceX(c,.76,.12,.29,22,25,ink);
}

export function dining(c: Ctx) {
  for (const x of [.08,1.04]) for (const y of [.1,2.32])
    box(c,x,y,0,.16,.16,12,"#966048","#86543e","#623f34");
  box(c,0,0,12,1.3,2.6,2,"#ecb777","#b57949","#9c5f3f");
  top(c,.43,0,.44,2.6,14,"#cc5d44");
  for (const y of [.5,1.8]) for (const x of [.04,.91]) {
    top(c,x,y,.34,.36,14,cream);
    top(c,x+.07,y+.07,.2,.22,14,"#c7ddd4");
  }
  box(c,.54,1.2,14,.22,.22,5,cream,steel,jade);
  box(c,.48,1.15,19,.34,.32,4,"#8dbf65","#468954","#2d7057");
}

// Cabinets keep the same footprint through all upgrades, so a design edit
// cannot invalidate a route or interrupt an agent's meal.
export function counter(index: number, env?: Environment) {
  const perk = env ? installed(env, index) : -1;
  return sprite("kitchen-unit"+perk, c => {
    box(c,0,0,0,1.3,.9,16,cream,"#326461","#244853");
    for (const x of [.04,.67]) {
      faceY(c,.9,x,x+.59,2,16,jade);
      faceY(c,.9,x+.17,x+.42,12,13,"#ffda88");
    }
    box(c,0,0,16,1.3,.9,2,cream,"#e8ceab",steel);
    if (perk === 0) {
      for (const x of [.1,.5,.9]) {
        box(c,x,.2,18,.3,.3,5,"#95623c","#d87249","#a44c35");
        box(c,x-.03,.17,23,.36,.36,6,"#95cd69","#53a962","#367750");
        box(c,x+.06,.24,29,.15,.18,3,"#bbdb65","#74b35e","#528347");
      }
    } else if (perk === 1 || perk === 2) {
      box(c,.2,.1,18,.9,.6,15,steel,perk === 1 ? "#429ba5" : "#8f4039",ink);
      faceY(c,.7,.32,.98,20,28,ink);
      faceY(c,.7,.4,.56,29,31,"#ffdc66");
      box(c,.5,.6,18,.26,.25,5,cream,cream,steel);
      if (perk === 1) box(c,.36,.2,33,.6,.4,8,"#b6f6fc","#61c6e7","#4394bb");
    } else if (perk === 3) {
      box(c,0,.05,18,1.3,.8,18,ink,"#409bb7","#27788b");
      faceY(c,.85,0,1.3,33,36,ink);
      faceY(c,.85,0,1.3,18,20,"#e8cb8c");
      faceY(c,.85,.18,.5,25,28,"#ff983d");
      faceY(c,.85,.72,1.03,28,30,"#ffd861");
      for (const x of [.13,.64,1.1]) faceY(c,.85,x,x+.08,20,23+x*4,"#84cc75");
    } else if (perk === 4) {
      drinks(c);
      faceY(c,.9,.2,1.1,1,5,ink);
      faceY(c,.9,0,1.3,36,43,"#e05b3b");
      faceY(c,.9,.26,1.04,38,41,cream);
    } else if (perk === 5) {
      box(c,.04,0,18,1.22,.67,23,"#af79cc","#774a96","#432f65");
      faceY(c,.67,.14,1.16,22,36,ink);
      faceY(c,.67,.24,1.06,37,40,"#ffca4d");
      for (const x of [.3,.55,.8]) faceY(c,.67,x,x+.16,30,33,"#68ecbc");
      faceY(c,.67,.54,.78,24,27,"#ff7ca4");
      box(c,.3,.72,18,.13,.13,5,"#ff8f6b","#df4134","#9d2829");
    }
  });
}
