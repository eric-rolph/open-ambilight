uniform mat4 uVP;
uniform vec3 uEye,uRight,uDown,uForward,uSize;
uniform vec2 uResolution, uPlanes;
uniform float uFocal;
uniform sampler2D uNoise;

vec3 viewVector(vec2 uv) {
    vec2 q = (uv - vec2(.5,.516)) * uResolution/uFocal;
    return uForward + q.x*uRight - q.y*uDown;
}
float viewDepth(float z) {
    return (uPlanes.x*uPlanes.y) / (uPlanes.y-z*(uPlanes.y-uPlanes.x));
}
float noise2(vec2 p) { return textureLod(uNoise,p*(1./128.),0.).r; }
float sq(float x){return x*x;}
float sat(float x){return clamp(x,0.,1.);}
