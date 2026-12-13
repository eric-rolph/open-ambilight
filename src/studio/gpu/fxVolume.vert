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
    float spread=motion.y, amount=motion.z;
    float H=uSize.y;
    int k=int(source.w);
    if(k<2) {
        bool haze=k==1;
        float height=(haze?.34:.068)+(haze?.45:.144)*amount;
        float width=(haze?.24:.08)+(haze?.49:.30)*spread;
        extent=vec3(width*uSize.x,height*H,(.21+.43*spread)*uSize.z);
        center=source.xyz-vec3(0.,extent.y*(haze?.33:.21),0.);
    } else {
        float age=layoutFx.z;
        float rise=k==2?.113:.27;
        float front=.16+.84*smoothstep(0.,min(rise,layoutFx.w*.47),age);
        float height=H*(.085+amount*(k==2?.51:.77))*front;
        float width=height*(.105+spread*(k==2?.18:.24));
        extent=vec3(width,.5*height,width);
        center=source.xyz-vec3(0.,extent.y,0.);
    }
    int shape=int(layoutFx.x);
    if(shape==0){
        extent.x*=1.5;
        extent.z*=.45;
    }else if(shape==1){
        extent.xz*=.75;
    }else if(shape==2){
        extent.x*=2.;
        extent.z*=.28;
    }else if(shape==3){
        float crest=.86+.14*sin(motion.x*3.+layoutFx.y*4.);
        extent.y*=crest;
        center.y=source.y-extent.y*(k<2?.32:1.);
    }else{
        float puff=1.-exp(-motion.x*4.);
        extent.xz*=.73+.64*puff;
    }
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
