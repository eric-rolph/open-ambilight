layout(location=0) in vec4 source;
layout(location=1) in vec4 tint;
layout(location=2) in vec4 motion;
layout(location=3) in vec4 layoutFx;
uniform float uRate,uTempo,uHaze;
uniform int uMistCount;
flat out vec3 emitter;
out float fold;
flat out vec4 power;
flat out vec3 info;
out vec2 uv;
out vec3 world;

// Integer mixing avoids frame-dependent sine hash precision on mobile GPUs.
uint mixBits(uint x) {
    x=(x^(x>>16u))*0x7feb352du;
    x=(x^(x>>15u))*0x846ca68bu;
    return x^(x>>16u);
}
float rand01(uint x) {return float(mixBits(x)>>8u)*(1./16777216.);}
vec2 turn(float a) {return vec2(cos(a),sin(a));}
vec2 normal(vec2 x) {return vec2(-x.y,x.x);}

// Use a world-space axis and a screen-space cross section. Projection keeps
// distant streaks subpixel stable and carries the correct perspective depth.
void ribbon(vec3 a,vec3 b,vec2 quad,float halfWidth) {
    vec4 p=uVP*vec4(a,1.),q=uVP*vec4(b,1.);
    vec2 dir=(q.xy/max(.01,q.w)-p.xy/max(.01,p.w))*uResolution;
    vec2 side=length(dir)<.001?vec2(1.,0.):normalize(normal(dir));
    uv=vec2(quad.x*2.-1.,quad.y);
    world=mix(a,b,quad.y);
    gl_Position=mix(p,q,quad.y);
    gl_Position.xy+=2.*side*uv.x*halfWidth*gl_Position.w/uResolution;
}

void spot(vec3 p,vec2 quad,vec2 radius,float spin) {
    vec2 axis=turn(spin);
    uv=quad*2.-1.;
    world=p;
    gl_Position=uVP*vec4(p,1.);
    vec2 delta=(axis*uv.x*radius.x+normal(axis)*uv.y*radius.y);
    gl_Position.xy+=2.*delta*gl_Position.w/uResolution;
}

// One continuous sweep per bank. Time is clip-local and speed-scaled, so
// pausing or seeking never depends on the duration of the previous frame.
void laser(int id,vec2 quad) {
    int pat=int(layoutFx.x);
    float row=layoutFx.y, spread=motion.y, amount=motion.z;
    float cycle=motion.x*uTempo*(6.2831853/16.);
    float offset=layoutFx.z*6.2831853;
    float drift=cycle+offset;
    float width=(.065+.59*spread)*(.78+.22*cos(2.*cycle));
    float roll=row*(.30+.34*sin(drift))+.13*sin(cycle*2.);
    float sweep=-row*(.53+.24*sin(drift))+.12*sin(2.*cycle);
    float y=.16-.59*source.y/uSize.y+.17*sin(drift+.75);
    if(pat==2) {
        roll+=.38*sin(cycle+row*1.3);
        width*=1.25;
    }
    vec3 axis=normalize(vec3(sweep,y,-1.));
    vec3 R=normalize(vec3(1.,0.,sweep));
    vec3 U=cross(R,axis);
    vec3 across=R*cos(roll)+U*sin(roll);
    vec3 vertical=U*cos(roll)-R*sin(roll);
    float reach=min(max(uSize.x,uSize.y),max(1.3*uSize.z,uSize.y*2.2))*(.41+.85*amount);
    vec3 toEye=normalize(uEye-source.xyz);
    power=tint;
    info=vec3(4.,cycle+motion.w*.4,0.);
    if(id==20) {
        // The visible emitter is independent of the room's haze setting.
        info.x=11.;
        float aperture=clamp(.034*uFocal/max(.01,dot(source.xyz-uEye,uForward)),.78,2.5);
        spot(source.xyz,quad,vec2(17.*aperture),0.);
        return;
    }
    if(uHaze<=0.&&uMistCount==0)return;
    power.w*=mix(.4,1.,amount)*min(1.,5./layoutFx.w);
    if(pat==1) {
        // A scanned closed ellipse. Two triangles per quad share corner 1
        // at the projector, with three consecutive samples on the far rim.
        int corner=gl_VertexID&3;
        float s=corner==1?0.:1.;
        float phase=(float(id)*2.+max(0.,float(corner-1)))*.025;
        float a=6.2831853*phase;
        vec2 ring=turn(a);
        float aspect=.49+.12*sin(drift*2.);
        float radius=width*.82;
        vec3 radial=across*ring.x+vertical*(ring.y*aspect);
        vec3 normalCone=normalize(across*ring.x+vertical*(ring.y/aspect)-axis*radius);
        // Interpolate the incidence at the rim for a smooth glancing edge.
        fold=s*dot(toEye,normalCone);
        world=source.xyz+(axis+radius*radial)*reach*s;
        gl_Position=uVP*vec4(world,1.);
        uv=vec2(phase*s,s);
        info.x=12.;
        return;
    }
    if(id==19) {
        if(pat!=2&&pat!=0)return;
        float side=quad.x*2.-1.;
        world=source.xyz+(axis+side*across*width)*quad.y*reach;
        uv=vec2(side*quad.y,quad.y);
        gl_Position=uVP*vec4(world,1.);
        info.x=10.;
        info.z=abs(dot(toEye,vertical));
        power.w*=pat==2?1.:.032;
        return;
    }
    int count=pat==2?2:pat==4?18:11;
    if(id>=count)return;
    float u=float(id)/float(count-1);
    vec2 ray=vec2(u*2.-1.,0.);
    if(pat==4) {
        float a=float(id)*6.2831853/float(count)+cycle;
        ray=turn(a)*(.74+.24*cos(5.*a+drift));
        ray.y*=.77;
    } else if(pat==0) {
        // Bunch adjacent lines into small combs as the fan opens.
        ray.x+=.064*sin(u*12.56637)*sin(2.*cycle+offset);
    } else if(pat==3) {
        ray.y=.33*sin(8.7*u-3.*cycle+row+offset);
    }
    vec3 dir=normalize(axis+width*(across*ray.x+vertical*ray.y));
    // Preserve subpixel lines across resolution tiers, with enough support
    // for a much wider, low energy halo around the very narrow core.
    power.w*=(pat==2?.44:1.)*(.66+.34*sq(cos(info.y*2.+u*3.14159)));
    float size=clamp(uResolution.y/740.,.85,2.2);
    info.z=7.5*size;
    ribbon(source.xyz,source.xyz+reach*dir,quad,info.z);
}

void particle(int id,vec2 quad,int k) {
    float amount=motion.z;
    float spread=motion.y;
    float t=motion.x;
    float H=uSize.y;
    float count=min(uRate,(k==9?91.:k==6?258.:k==5?294.:361.)*(.16+.84*amount));
    if(float(id)>=count)return;
    uint base=uint(id)+uint(motion.w*65536.)*397u;
    float a=rand01(base),b=rand01(base+443u),c=rand01(base+901u),d=rand01(base+1291u);
    float phase=c*6.283185;
    int shape=int(layoutFx.x);
    vec2 dir=turn(phase);
    // Keep the trajectories in world space as the camera orbits.
    if(shape==0)dir=vec2(dir.x*1.28+.36*layoutFx.y,dir.y*.26);
    else if(shape==2)dir=vec2((a-.5)*3.,dir.y*.09);
    else if(shape==3)dir+=vec2(.64*sin(2.7*t+3.*layoutFx.y),.21*cos(2.7*t));
    power=tint;
    info=vec3(float(k),t,phase);
    vec3 p=source.xyz;
    if(k==5) {
        // A staggered, continuously renewed fountain of ballistic streaks.
        float cycle=t/(.64+.91*amount)+a*(shape==4?.10:1.);
        float life=fract(cycle);
        float rise=(.095+.59*amount)*(.43+.57*b);
        float side=(.023+.31*spread)*sqrt(d)*life;
        vec3 v=vec3(dir.x*side,-3.15*rise*life*(1.-.8*life),dir.y*side);
        vec3 velocity=vec3(dir.x*side/max(.001,life),-3.15*rise*(1.-1.6*life),dir.y*side/max(.001,life));
        p+=H*v;
        float tail=min(life,.025+.063*d);
        power.w*=smoothstep(.0,.035,life)*(1.-smoothstep(.38,1.,life))*(.52+.48*b);
        power.rgb=mix(power.rgb,vec3(1.,.88,.61),.64*(1.-life));
        ribbon(p-H*tail*velocity,p,quad,1.+d*.6);
        return;
    }
    if(k==6) {
        // A radial burst loses speed to drag, then sags under gravity. All
        // stars in a shell share an age. Successive shells rotate at launch.
        float cycle=t/(1.7+.82*amount)+.023+.032*motion.w;
        float life=fract(cycle);
        float yaw=phase+floor(cycle)*1.573;
        float lat=a*2.-1.;
        vec2 side=turn(yaw)*sqrt(max(0.,1.-lat*lat));
        vec3 flight=vec3(side.x,lat,side.y);
        if(shape==1)flight.y=-abs(flight.y);
        if(shape==0)flight=normalize(vec3(flight.x,-.02-abs(flight.y),flight.z*.22));
        if(shape==2)flight=vec3(side.x,side.y,.08*lat);
        if(shape==3)flight.y*=.45+.5*sin(3.*yaw+t);
        float size=(.10+.41*amount)*(.42+.74*spread)*(.31+.69*pow(b,.43));
        float drift=exp(-3.9*life);
        vec3 velocity=flight*size*3.9*drift+vec3(.025,.42*life,0.);
        p+=H*(flight*size*(1.-drift)+vec3(.025*life,.21*life*life,0.));
        float tail=min(life,.075+.21*d);
        power.w*=(1.-smoothstep(.36+.22*c,.88+.12*a,life))*(.59+.41*sq(cos(phase+t*9.)));
        power.rgb=mix(power.rgb,vec3(1.,.93,.74),.38*drift+.18*d);
        ribbon(p-H*tail*velocity,p,quad,1.36+1.06*b);
        return;
    }
    float spin=phase;
    float size;
    vec2 aspect=vec2(1.);
    if(k==7) {
        // Confetti leaves a low source in a fast fan. Paper twists, stalls
        // and floats back down. A suspended source releases it from above.
        float period=2.85+1.7*b;
        float life=fract(a+t/period);
        float ceiling=source.y/H;
        if(ceiling>.6) {
            // A low cannon starts with a shower of paper, then renews in
            // staggered flights. Recycle a flake only after it has faded.
            float elapsed=t+.17-a*.68;
            if(elapsed<0.)return;
            life=fract(elapsed/period);
        }
        float rise=(.18+.65*amount)*(.54+.46*b)*ceiling;
        float fall=1.-ceiling;
        float wind=.11*life+.037*sin(phase+life*10.);
        float reach=(.025+.58*spread)*(.34+.66*b)*(1.-exp(-5.6*life));
        if(shape==1)reach*=life*.8;
        vec2 fan=dir*reach+vec2(wind,.04*cos(life*8.+phase))*life;
        p+=H*vec3(fan.x,fall*pow(life,1.34)-rise*(1.-exp(-12.*life))*(1.-sq(life)),fan.y);
        spin+=t*(2.+d*6.);
        aspect=vec2(.34+.33*abs(cos(spin*1.3)),1.32);
        size=.0031+.0039*d;
        vec3 foil=.51+.49*cos(vec3(phase,phase-2.094,phase+2.094));
        power.rgb=mix(power.rgb,foil,.48+.36*d);
        power.w*=smoothstep(.0,.056,life)*(1.-smoothstep(.85,1.,life))*(.31+.69*sq(cos(spin*.73)));
    } else {
        bool bubble=k==9;
        float life=fract(a+t*(.112+.141*d)*(bubble?1.23:1.));
        float signY=bubble&&source.y>.4*H?-1.:1.;
        float range=signY<0.?source.y:H-source.y;
        float sweep=sin(phase+t*(.66+d*.47));
        float x=(b-.5)*(.09+spread*1.22)*uSize.x;
        float z=(c-.5)*(.075+spread*.60)*uSize.z;
        if(shape==1){ x*=.04+.6*life;z*=.04+.45*life; }
        if(shape==0){ x+=life*H*.43*layoutFx.y;z*=.25; }
        if(shape==3)x+=H*.18*sin(t+phase+life*4.);
        if(shape==4){ x=dir.x*H*spread*life;z=dir.y*H*spread*life; }
        float drift=(.077*life+.024*sweep)*H;
        p+=vec3(x+drift,signY*life*range,z+.017*H*cos(phase+t));
        power.w*=smoothstep(.0,.063,life)*(1.-smoothstep(.91,1.,life))*(.48+.52*d);
        size=bubble?(.006+.018*sq(d)):(.0018+.0029*d);
    }
    float pixels=H*uFocal*size/max(.01,dot(p-uEye,uForward));
    float radius=clamp(pixels,k==9?2.7:1.22,k==9?26.:6.);
    spot(p,quad,radius*aspect,spin);
}

void main() {
    int id=gl_VertexID>>2;
    vec2 corner=vec2(float(gl_VertexID&1),float((gl_VertexID>>1)&1));
    // Cull unused quads before rasterization.
    gl_Position=vec4(2.,2.,2.,1.);
    emitter=source.xyz;
    fold=0.;
    world=source.xyz;
    uv=corner;
    info=vec3(0.);
    power=vec4(0.);
    int k=int(source.w);
    if(k==4)laser(id,corner);
    else particle(id,corner,k);
}
