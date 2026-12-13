in vec2 uv;
out vec4 pixel;
uniform sampler2D uSource;
uniform vec2 uStep;
uniform float uCut;
void main(){
    vec3 v=texture(uSource,uv).rgb*.227027;
    vec2 d=uStep*1.384615;
    v+=.316216*(texture(uSource,uv+d).rgb+texture(uSource,uv-d).rgb);
    d=uStep*3.230769;
    v+=.070270*(texture(uSource,uv+d).rgb+texture(uSource,uv-d).rgb);
    pixel=vec4(max(v-uCut,0.),1.);
}
