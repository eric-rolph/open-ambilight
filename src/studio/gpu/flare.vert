// Tiny camera-facing sprites for light scattered inside the virtual lens.
// The barrel, glass and aperture are solid geometry in the preceding pass.
layout(location=0) in vec4 source;
layout(location=1) in vec4 direction;
layout(location=2) in vec4 power;
layout(location=4) in vec4 optics; // w defaults to 1 for a clear gate
uniform sampler2D uDepth;
uniform float uStrength;
flat out vec3 energy;
out vec2 local;
void main(){
    vec4 clip=uVP*vec4(source.xyz,1.);
    if(clip.w<=uPlanes.x){
        gl_Position=vec4(2.,2.,0.,1.);
        energy=vec3(0.);
        local=vec2(0.);
        return;
    }
    vec2 center=clip.xy/clip.w;
    float z=viewDepth(textureLod(uDepth,center*.5+.5,0.).r);
    float frontal=dot(normalize(uEye-source.xyz),direction.xyz);
    float clear=(1.-smoothstep(.065,.17,clip.w-z))*smoothstep(-.22,.28,frontal);
    energy=power.rgb*clear*uStrength*(.64+3.4*sq(sat(frontal)))*optics.w;
    local=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.;
    float radius=max(9.,source.w*uFocal*6.5/clip.w);
    gl_Position=vec4(center+local*2.*radius/uResolution,0.,1.);
}
