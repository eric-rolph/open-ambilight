in vec2 local;
flat in vec3 energy;
out vec4 glow;
void main(){
    float r=length(local);
    vec2 crossLine=abs(local);
    float streak=exp2(-46.*min(crossLine.y,crossLine.x*1.6));
    float glowProfile=exp2(-7.*r)+streak*.19;
    float core=1.-smoothstep(.025,.18,r);
    float peak=max(energy.r,max(energy.g,energy.b));
    vec3 light=energy*glowProfile+core*(energy*1.4+peak*.58);
    glow=vec4(light*(1.-smoothstep(.42,1.,r)),0.);
}
