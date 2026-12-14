// Shared world-space envelope for volume integration and local shaft scattering.
void fxBounds(vec4 source,vec4 motion,vec4 layoutFx,out vec3 center,out vec3 extent){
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
}
