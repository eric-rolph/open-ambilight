in vec2 uv;
out vec4 pixel;
uniform sampler2D uImage,uNearGlow,uFarGlow;
uniform float uBloom;
vec3 read(vec2 q){return texture(uImage,q).rgb;}
float luma(vec3 c){return dot(c,vec3(.299,.587,.114));}
void main(){
    vec2 px=1./uResolution;
    vec3 image=read(uv);
    // Subpixel edge smoothing on high contrast trusses and diode outlines.
    vec3 n=read(uv+vec2(0.,px.y)), s=read(uv-vec2(0.,px.y));
    vec3 e=read(uv+vec2(px.x,0.)), w=read(uv-vec2(px.x,0.));
    vec3 meanColor=.25*(n+s+e+w);
    float edge=abs(luma(meanColor)-luma(image));
    image=mix(image,meanColor,.29*smoothstep(.025,.13,edge));
    vec3 bloom=texture(uNearGlow,uv).rgb;
    vec3 halation=texture(uFarGlow,uv).rgb;
    vec3 color=image*image*4.;
    color+=uBloom*(bloom*bloom*5.+halation*halation*7.4);
    vec2 st=uv*2.-1.;
    color*=max(.56,1.-.16*dot(st,st));
    // Luminance-preserving shoulder plus a little white in the hottest lenses.
    float peak=max(color.r,max(color.g,color.b));
    color*=1.48/(1.+1.24*peak);
    color=mix(color,vec3(1.),.24*smoothstep(1.35,4.6,peak));
    float dither=(fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.00583))))-.5)/255.;
    pixel=vec4(sqrt(clamp(color,0.,1.))+dither,1.);
}
