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

// The scan is a curve on the plane perpendicular to the projector axis.
// Emit the same curve twice, as a continuous swept surface and as discrete
// dwell points. Both representations share the same apex, pose and clock.
uniform vec4 uScan[LASER_MAX]; // rays, opening, down, spectrum
uniform vec2 uArt[ART_MAX]; // artwork offsets in venue space
uniform vec2 uPhrase[LASER_MAX]; // articulation and musical beats, independent of sweep speed
uniform vec2 uBeamExtra[LASER_MAX]; // BeamBrush divergence (0..1), chopper blank rate (Hz)
out vec3 scanTint;
const float tau=6.28318530718;

vec2 traceShape(int shape,float u,float phase,float row,float pose) {
    float x=u*2.-1.;
    if(shape==1||shape==5||shape==4) {
        float theta=tau*u+phase;
        float aspect=shape==1?.57+.13*cos(2.*phase):.82;
        float radius=shape==4?.78+.19*cos(6.*theta+phase):.82;
        if(shape==5)radius+=.103*cos(3.*theta-phase*2.);
        return vec2(1.,aspect)*turn(theta)*radius;
    }
    if(shape==3) return vec2(x,(.27+.12*pose)*sin(tau*u*1.4-2.*phase+row));
    if(shape==6) {
        // Two counter-rotating combs pivot through one another.
        float bank=u<.5?-1.:1.;
        float lane=fract(min(u,.99999)*2.)*2.-1.;
        return vec2(lane,bank*(.36*cos(phase)+lane*(.24+.44*sin(phase))));
    }
    if(shape==7) {
        float a=7.6*u-2.*phase+.5*row;
        return vec2(x+.105*sin(2.*a),.31*cos(a)+.11*sin(2.*a+phase));
    }
    if(shape==9) {
        // Vertical floor-to-ceiling laser curtain (Eric Prydz HOLO)
        return vec2(0.06*sin(phase+row), x);
    }
    if(shape==10) {
        // 2D volumetric beam cage / matrix (Excision / Anyma)
        float idx=floor(u*16.);
        float col=mod(idx,4.)/1.5-1.;
        float rw=floor(idx/4.)/1.5-1.;
        return vec2(col,rw)*.86;
    }
    if(shape==11) {
        // Dual counter-twisted corkscrew vortex helix
        float theta=tau*u*2.+phase;
        float arm=u<.5?1.:-1.;
        float rad=.25+.62*abs(x);
        return arm*turn(theta)*rad;
    }
    if(shape==12) {
        // Multi-tiered stacked horizontal prism fans
        float tier=floor(min(u,.9999)*3.)-1.;
        float lane=fract(min(u,.9999)*3.)*2.-1.;
        return vec2(lane,tier*(.36+.14*cos(phase))+.05*sin(lane*4.+phase));
    }
    if(shape==0)x+=.11*sin(tau*u*2.)*cos(phase);
    return vec2(x,0.);
}

// Offset the hue from the chosen swatch. Preserve peak and saturation,
// including true black, and close the gamut continuously around a ring.
vec3 spectrum(vec3 rgb,float offset) {
    if(offset==0.)return rgb;
    vec3 c=sqrt(rgb);
    float hi=max(c.r,max(c.g,c.b)),lo=min(c.r,min(c.g,c.b)),d=hi-lo;
    if(d<.0001)return rgb;
    float h=hi==c.r?(c.g-c.b)/d:hi==c.g?2.+(c.b-c.r)/d:4.+(c.r-c.g)/d;
    vec3 wheel=clamp(abs(fract(h/6.+offset+vec3(0.,.6666667,.3333333))*6.-3.)-1.,0.,1.);
    vec3 result=lo+d*wheel;
    return result*result;
}
void laser(int id,vec2 quad) {
    int pat=int(layoutFx.x);
    vec4 scan=uScan[gl_InstanceID];
    // Virtual vector preview uses the same envelope as the review workspace.
    // A ribbon on the drawing plane traces each edge, with haze to the source.
    if(pat==8) {
        power=tint;
        if(id==48) {
            info.x=11.;
            float aperture=clamp(.034*uFocal/max(.01,dot(source.xyz-uEye,uForward)),.8,2.75);
            spot(source.xyz,quad,vec2(29.,18.)*aperture,0.);
            return;
        }
        int n=int(layoutFx.y);
        int i=id%24;
        if(i>=n)return;
        vec3 a=scan.xyz+vec3(uArt[i],0.);
        float phase=float(i)/float(n);
        power.rgb=spectrum(tint.rgb,scan.w*(phase-.5));
        power.w*=mix(.4,1.,motion.z)*min(1.,5./layoutFx.w);
        info.z=8.*clamp(uResolution.y/760.,.82,2.35);
        if(id<24) {
            if(i==n-1&&layoutFx.z<.5)return;
            vec3 b=scan.xyz+vec3(uArt[(i+1)%n],0.);
            power.w/=layoutFx.w;
            info.x=13.;
            ribbon(a,b,quad,info.z);
        } else {
            if(uHaze<=0.&&uMistCount==0)return;
            info.x=4.;
            ribbon(source.xyz,a,quad,info.z);
        }
        return;
    }
    float row=layoutFx.y, amount=motion.z;
    int gesture=int(uPhrase[gl_InstanceID].x);
    float clockBeat=uPhrase[gl_InstanceID].y;
    float beat=motion.x*uTempo;
    float cycle=beat*(tau/16.);
    float offset=layoutFx.z*tau;
    // Keep each release legible for a beat, then fold, cross and reopen.
    // Periodic easing is continuous in both angle and angular velocity.
    float drift=cycle-.19*sin(4.*cycle);
    float wave=sin(drift);
    float counter=cos(2.*drift);
    float pose=.5+.5*counter;
    float pulse=pow(.5+.5*cos(clockBeat*tau),3.);
    float bar=clockBeat*tau*.25;
    float trade=.5+.5*cos(bar+abs(row)*3.14159265);
    float width=(.042+.74*scan.y)*(.64+.36*pose);
    float hand=row>0.?-1.:1.;
    float roll=hand*((.29+.42*wave)+.09*sin(2.*cycle+offset));
    float sweep=-row*(.60-.21*counter)+hand*.06*sin(drift+offset);
    if(abs(row)<.001) {
        roll=.14*sin(2.*cycle+offset);
        sweep=.08*sin(drift+offset);
    }
    float y=.016-.52*(source.y/uSize.y-.34)+.096*sin(drift+offset)+.80*(scan.z-.5);
    if(pat==0&&layoutFx.w>=3.) {
        // Trade the middle and outside banks over two bars. Give the
        // center blades a different pitch so they clear the lead image.
        y+=.19*(1.-abs(row))*counter;
        roll*=1.-2.*smoothstep(.05,.64,1.-abs(row));
        width*=.85+.15*abs(row);
    }
    if(pat==1||pat==5||pat==4) {
        sweep=-row*(.76+.13*wave)+hand*.045*sin(drift+offset);
        roll+=drift*hand;
        width*=pat==5?.87:.96;
    } else if(pat==2||pat==7) {
        roll=-row*(.24+.43*cos(drift))+hand*.065*sin(drift+offset);
        y+=.06;
        sweep-=row*.15;
        width*=1.24;
    } else if(pat==3) {
        roll=-row*.19+hand*.15*sin(2.*cycle);
        width*=1.13;
    }
    if(gesture==1) {
        // Open into the accent, then gather over the following beat.
        float open=.5+.5*cos(bar*2.-.62*sin(bar*2.));
        width*=.48+.52*open;
        roll+=hand*.15*(1.-open);
    }
    if(gesture==3) {
        width*=.52+.48*trade;
        sweep+=hand*.17*(1.-trade);
    }
    float zDir=source.z<0.?1.:-1.;
    vec3 axis=normalize(vec3(sweep,y,zDir));
    vec3 R=normalize(vec3(-zDir,0.,sweep));
    vec3 U=cross(R,axis);
    vec3 across=R*cos(roll)+U*sin(roll);
    vec3 vertical=U*cos(roll)-R*sin(roll);
    across*=hand;
    float reach=max(uSize.x,max(1.36*uSize.z,uSize.y*2.2))*(.52+.96*amount);
    vec3 toEye=normalize(uEye-source.xyz);
    power=tint;
    vec2 extra=uBeamExtra[gl_InstanceID];
    // Rhythmic laser chopper blanking (1-24 Hz synced shutter dashes)
    if(extra.y>.05){
        float chop=fract(motion.x*extra.y+row*.25);
        power.w*=chop<.45?1.:.04;
    }
    if(gesture==3)power.w*=.11+.89*trade;
    info=vec3(4.,cycle,0.);
    if(id==48) {
        info.x=11.;
        float aperture=clamp(.034*uFocal/max(.01,dot(source.xyz-uEye,uForward)),.8,2.75);
        spot(source.xyz,quad,vec2(29.,18.)*aperture,0.);
        return;
    }
    if(uHaze<=0.&&uMistCount==0)return;
    power.w*=mix(.4,1.,amount)*min(1.,5./layoutFx.w);
    bool ring=pat==1||pat==4||pat==5;
    float phase=drift+.35*sin(cycle+offset);
    float steps=scan.x;
    if(id<24) {
        if(pat==6||pat==4||pat==9)return;
        // Two triangular sectors per quad. Match vertices on adjoining
        // sectors and interpolate a signed incidence to find tangent folds.
        int corner=gl_VertexID&3;
        float s=corner==1?0.:1.;
        float u=(float(id)*2.+max(0.,float(corner-1)))/48.;
        vec2 ray=traceShape(pat,u,phase,row,pose);
        vec2 tangent=traceShape(pat,u+.002,phase,row,pose)-traceShape(pat,u-.002,phase,row,pose);
        vec3 dir=axis+width*(across*ray.x+vertical*ray.y);
        vec3 norm=normalize(cross(dir,across*tangent.x+vertical*tangent.y));
        fold=s*dot(toEye,norm);
        world=source.xyz+dir*reach*s;
        gl_Position=uVP*vec4(world,1.);
        uv=vec2(u*s,s);
        info=vec3(ring?12.:10.,gesture==2?bar:phase,steps);
        scanTint=s*spectrum(tint.rgb,scan.w*(ring?.49*cos(tau*u+phase):(u-.5)));
        power.w*=pat==0?.018:pat==3?.042:pat==5?.28:1.;
        return;
    }
    int n=id-24;
    if(float(n)>=steps)return;
    float u=float(n)/(steps-1.);
    if(ring) u=float(n)/steps;
    if(pat==6) {
        float halfN=floor(steps*.5);
        u=float(n)<halfN?.499*float(n)/max(1.,halfN-1.):.5+.499*(float(n)-halfN)/(steps-halfN-1.);
    }
    vec2 ray=traceShape(pat,u,phase,row,pose);
    vec3 dir=normalize(axis+width*(across*ray.x+vertical*ray.y));
    float runner=.5+.5*cos(tau*u*(ring?2.:1.)-4.*cycle+abs(row)*1.2);
    float dwell=.63+.37*sq(runner);
    // The two endpoints of an open scan carry more energy at turnaround.
    if(pat==2||pat==7)dwell*=n==0||float(n)==steps-1.?.69:.04+.26*pow(runner,5.);
    if(pat==1)dwell*=.04+.14*pow(runner,6.);
    if(pat==5)dwell*=.48+.52*sq(cos(tau*u*2.+cycle*3.));
    if(gesture==2) {
        float travel=pow(.5+.5*cos(tau*u*2.-bar*2.),4.);
        dwell*=.19+1.06*travel;
    }
    float tintPhase=ring?.49*cos(tau*u+phase):u-.5;
    power.rgb=spectrum(tint.rgb,scan.w*tintPhase);
    power.w*=dwell*dwell*(.85+.15*pulse)*min(1.,16./steps);
    float size=clamp(uResolution.y/760.,.82,2.35);
    // BeamBrush divergence smoothly broadens the volumetric laser ray width
    info.z=(9.2+16.*extra.x)*size;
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
    scanTint=vec3(0.);
    world=source.xyz;
    uv=corner;
    info=vec3(0.);
    power=vec4(0.);
    int k=int(source.w);
    if(k==4)laser(id,corner);
    else particle(id,corner,k);
}
