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
    geometry=vec4(.5*n+.5,kind/255.);
}
