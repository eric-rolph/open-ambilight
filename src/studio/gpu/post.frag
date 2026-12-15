in vec2 uv;
out vec4 pixel;
uniform sampler2D uSource;
uniform vec2 uStep,uPair;
uniform float uCut;
// Prefilter both axes when shrinking. At 3:1 the four bilinear taps give
// every pixel of a 3x3 footprint equal weight, including a one-pixel laser
// between rows. The vertical blur stays at the reduced resolution.
vec3 footprint(vec2 p) {
    vec2 q=vec2(uPair.x,-uPair.y);
    return .25*(texture(uSource,p+uPair).rgb+texture(uSource,p-uPair).rgb+
                texture(uSource,p+q).rgb+texture(uSource,p-q).rgb);
}
void main(){
    if(uPair.x>0. || uPair.y>0.){
        vec2 dx=uStep;
        vec3 v=.34*footprint(uv)+.24*(footprint(uv+dx)+footprint(uv-dx))
                                  +.09*(footprint(uv+2.*dx)+footprint(uv-2.*dx));
        // Threshold brightness once to retain the hue of coloured LEDs.
        float peak=max(v.r,max(v.g,v.b));
        pixel=vec4(v*max(0.,1.-uCut/max(.0001,peak)),1.);
        return;
    }
    vec3 v=texture(uSource,uv).rgb*.227027;
    vec2 d=uStep*1.384615;
    v+=.316216*(texture(uSource,uv+d).rgb+texture(uSource,uv-d).rgb);
    d=uStep*3.230769;
    v+=.070270*(texture(uSource,uv+d).rgb+texture(uSource,uv-d).rgb);
    pixel=vec4(v,1.);
}
