in vec3 pos,norm,tint;
flat in float kind;
layout(location=0) out vec4 base;
layout(location=1) out vec4 geometry;
void main() {
    vec3 n=normalize(norm);
    vec3 eye=normalize(uEye-pos);
    if(dot(n,eye)<0.) n=-n;
    vec3 albedo=tint;
    if (kind==1.) {
        // Black touring deck with machined seams, narrow scrapes and scuffs.
        vec2 panel=pos.xz*vec2(.5,1.);
        vec2 edge=abs(fract(panel+.5)-.5);
        vec2 seam=smoothstep(vec2(.001),max(fwidth(panel)*.72,vec2(.0035)),edge);
        float grain=noise2(pos.xz*vec2(52.,6.))-.5;
        albedo*= (.86+grain*.22+.20*noise2(pos.xz*1.6))*(.73+.27*seam.x*seam.y);
        n=normalize(n+vec3(grain*.014,0.,(noise2(pos.xz*9.)-.5)*.009));
    } else if (kind==11.) {
        // The surveyed terrain spans hundreds of metres. Blend orthogonal
        // detail projections on the cliff walls to avoid long stretched seams.
        vec3 axes=n*n;
        vec3 uv=pos*.34;
        float fault=dot(axes,vec3(noise2(uv.yz),noise2(uv.xz),noise2(uv.xy)));
        float bedding=pos.y+pos.z*.54+pos.x*.09+1.1*fault;
        float strata=noise2(vec2(bedding*1.2,(pos.x+pos.z)*.08));
        float grain=noise2(vec2(pos.x-pos.z*.7,bedding)*3.);
        float stone=.6+.46*fault+.20*strata+.15*grain;
        float distanceFade=smoothstep(90.,285.,length(uEye-pos));
        albedo=mix(albedo*stone,vec3(.19,.18,.24),distanceFade*.86);
        n=normalize(n+vec3(fault-.5,grain-.5,strata-.5)*.24);
    } else if (kind==2.) {
        // Strata are anchored to the rock, independent of the camera.
        vec2 uv=vec2(pos.x+pos.z*.73,pos.y+pos.z*.21-pos.x*.37);
        float fault=noise2(uv*.72);
        uv.y+=.14*fault;
        float coarse=noise2(uv*vec2(1.4,8.));
        float band=noise2(uv*vec2(3.,49.));
        float grain=noise2(uv*37.);
        float light=.49+.42*coarse+.21*band+.13*grain;
        light*=.68+.32*smoothstep(.12,.26,band+.19*fault);
        albedo*=light*vec3(1.,.78+.26*coarse,.75+.23*coarse);
        n=normalize(n+vec3(fault-.5,band-.5,grain-.5)*.37);
    } else if(kind==4.) {
        float fold=sin(pos.x*23.+.45*sin(pos.x*8.+pos.y*.1));
        n=normalize(n+vec3(fold*.53,0.,0.));
        albedo*=.64+.26*fold;
    }
    base=vec4(albedo,1.);
    geometry=vec4(.5*n+.5,(kind==11.?2.:kind)/255.);
}
