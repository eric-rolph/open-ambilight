layout(location=0) in vec4 source;
layout(location=1) in vec4 tint;
layout(location=2) in vec4 motion;
layout(location=3) in vec4 layoutFx;
flat out vec4 origin,power,flow;
flat out vec3 center,extent;
out vec2 uv;

void main() {
    origin=source;
    power=tint;
    flow=motion;
    fxBounds(source,motion,layoutFx,center,extent);
    // An enclosing box in world space remains valid for every camera.
    vec2 lo=vec2(1.),hi=vec2(-1.);
    for(int i=0;i<8;i++) {
        vec3 corner=vec3(float(i&1),float((i>>1)&1),float(i>>2))*2.-1.;
        vec4 p=uVP*vec4(center+extent*corner,1.);
        vec2 q=p.xy/max(.001,p.w);
        lo=min(lo,q);
        hi=max(hi,q);
    }
    vec2 corner=vec2(float(gl_VertexID&1),float((gl_VertexID>>1)&1));
    vec2 ndc=mix(lo,hi,corner);
    uv=ndc*.5+.5;
    gl_Position=vec4(ndc,0.,1.);
}
