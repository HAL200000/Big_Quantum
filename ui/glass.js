// One optical scene shared by the background and all lenses; HTML supplies the text and hit targets.
function makeGlassRenderer(canvas) {
  const gl = canvas.getContext("webgl", {alpha:true, antialias:false, depth:false, stencil:false});
  if (!gl) return null;
  const vertex = `
    attribute vec2 vertex;
    uniform vec4 bounds;
    uniform vec2 size;
    varying vec2 pixel;
    void main() {
      pixel = bounds.xy + vertex * bounds.zw;
      gl_Position = vec4(pixel / size * vec2(2.,-2.) + vec2(-1.,1.), 0.,1.);
    }`;
  const fragment = `
    precision highp float;
    varying vec2 pixel;
    uniform vec2 size, center, lightOffset;
    uniform float radius, scale, contact, seconds;
    uniform sampler2D sky;
    uniform vec3 tint;

    float bell(float x) { return exp(-x*x); }

    vec3 auroraPalette(float phase) {
      float u=fract(phase);
      vec3 blue=vec3(.72,.85,.99);
      vec3 mistBlue=vec3(.79,.86,.98);
      vec3 periwinkle=vec3(.79,.82,.99);
      vec3 lilac=vec3(.88,.79,.96);
      vec3 rose=vec3(.99,.78,.89);
      vec3 mauve=vec3(.93,.81,.97);
      vec3 c=mix(blue,mistBlue,smoothstep(0.,.16,u));
      c=mix(c,periwinkle,smoothstep(.16,.33,u));
      c=mix(c,lilac,smoothstep(.33,.48,u));
      c=mix(c,rose,smoothstep(.48,.64,u));
      c=mix(c,mauve,smoothstep(.64,.81,u));
      return mix(c,blue,smoothstep(.81,1.,u));
    }

    vec3 aurora(vec2 uv) {
      float x=uv.x;
      // Keep the centerline on the viewport diagonal. Its width tapers on
      // a longer interval so the screen crops both ends at a finite width.
      float s=1./(1.+exp(-8.*(x-.5)));
      float end=1./(1.+exp(4.));
      float bend=(s-end)/(1.-2.*end);
      float climb=mix(x,bend,.54);
      float centerY=1.-climb;
      float slope=mix(1.,8.*s*(1.-s)/(1.-2.*end),.54)*size.y/size.x;
      float along=.5*(x+climb);
      float midDistance=(2.*along-1.)/1.48;
      float taper=(sqrt(1.04)-sqrt(midDistance*midDistance+.04))/(sqrt(1.04)-.2);
      float halfWidth=.205*taper*sqrt(1.+slope*slope);
      float across=(uv.y-centerY)/max(.001,halfWidth);
      float envelope=1.-smoothstep(.26,1.,abs(across));
      float phase=1.20*along-seconds/19.;
      vec3 ink=auroraPalette(phase+.13*across);
      float gleam=bell((across+.22)/.24)*(.5+.5*cos(6.283185*phase-.9));
      return mix(vec3(1.),ink,envelope*(.57-.15*gleam));
    }

    vec3 backgroundAt(vec2 p) {
      return texture2D(sky,vec2(p.x/size.x,1.-p.y/size.y)).rgb;
    }

    // The luminous sheet lies behind the sphere. Rays facing the viewer see the broad,
    // neutral room light. Rays approaching the horizon transition to it continuously.
    vec3 environment(vec3 origin, vec3 ray, float distanceToSheet) {
      float facing=-ray.z;
      float skylight=smoothstep(-.44,.79,-ray.y+.12*lightOffset.y);
      vec3 ambient=mix(vec3(.68,.71,.76),vec3(1.),skylight);
      // The neutral horizon gives curved glass an edge even against an almost white sky.
      ambient-=vec3(.17,.16,.14)*bell((ray.z-.10)/.20)*(.64+.36*ray.x);
      float travel=(distanceToSheet+origin.z)/max(.055,facing);
      vec3 sheet=backgroundAt(center+radius*(origin.xy+travel*ray.xy));
      return mix(ambient,sheet,smoothstep(.015,.33,facing));
    }

    void main() {
      if(radius<0.) { gl_FragColor=vec4(aurora(pixel/size),1.); return; }
      if(radius==0.) { gl_FragColor=vec4(backgroundAt(pixel),1.); return; }
      vec2 xy = (pixel-center)/radius;
      float rr = length(xy);
      float aa = 1./(scale*radius);
      float coverage = 1.-smoothstep(1.-aa*.6,1.+aa*.6,rr);
      vec2 shadowXY = xy - vec2(.045,.12+.035*contact);
      float sd = length(shadowXY)-.94;
      float shadow = .125*exp(-max(sd,0.)*max(sd,0.)/.019);
      if (coverage<=0.) { gl_FragColor=vec4(.34,.39,.44,shadow); return; }
      float z = sqrt(max(.001,1.-dot(xy,xy)));
      vec3 normal = normalize(vec3(xy,z));
      vec3 incident = normalize(vec3(lightOffset*.026,-1.));
      vec3 inside = refract(incident,normal,1./1.46);
      vec3 exitPoint = normal - 2.*dot(inside,normal)*inside;
      vec3 outgoing = refract(inside,-normalize(exitPoint),1.46);
      float depth=2.38-.07*contact;
      vec3 transmitted=environment(exitPoint,outgoing,depth);
      float fresnel=.035+.965*pow(1.-clamp(dot(normal,-incident),0.,1.),5.);
      vec3 reflection=environment(normal,reflect(incident,normal),depth);
      // A second internal path contributes the faint curved echo near the rim.
      vec3 internalReturn=reflect(inside,normalize(exitPoint));
      vec3 nextExit=exitPoint-2.*dot(exitPoint,internalReturn)*internalReturn;
      vec3 exitRay=refract(internalReturn,-normalize(nextExit),1.46);
      vec3 internalLight=environment(nextExit,exitRay,depth);
      vec3 color=fresnel*reflection+(1.-fresnel)*mix(transmitted*tint,internalLight,fresnel);
      // Resolve the very thin glass silhouette over approximately one display pixel.
      float rim=smoothstep(1.-2.*aa,1.-.4*aa,rr);
      color=mix(color,vec3(.53,.59,.66),rim*.38);
      gl_FragColor = vec4(color,coverage);
    }`;
  const program = gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) return null;
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program,gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]),gl.STATIC_DRAW);
  const attr = gl.getAttribLocation(program,"vertex");
  gl.enableVertexAttribArray(attr);
  gl.vertexAttribPointer(attr,2,gl.FLOAT,false,0,0);
  const u = Object.fromEntries(["size","bounds","center","radius","scale","lightOffset","contact","tint","seconds","sky"]
    .map(name=>[name,gl.getUniformLocation(program,name)]));
  const texture=gl.createTexture(), target=gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D,texture);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.uniform1i(u.sky,0);
  let skyWidth=0,skyHeight=0,lastSkyTime=-1;
  const viewportLimit=gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  const textureLimit=gl.getParameter(gl.MAX_TEXTURE_SIZE);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  return function draw(orbs,light,seconds) {
    const width=canvas.clientWidth,height=canvas.clientHeight;
    const chart=canvas.parentElement.getBoundingClientRect();
    const viewport=canvas.getBoundingClientRect();
    const offsetX=chart.left-viewport.left,offsetY=chart.top-viewport.top;
    const ratio=Math.min(window.devicePixelRatio||1,viewportLimit[0]/width,
      viewportLimit[1]/height,textureLimit/width,textureLimit/height);
    const pw=Math.round(width*ratio),ph=Math.round(height*ratio);
    if(canvas.width!==pw||canvas.height!==ph) {
      canvas.width=pw; canvas.height=ph;
    }
    gl.uniform2f(u.size,width,height);
    gl.uniform4f(u.bounds,0,0,width,height);
    const resizeSky=skyWidth!==pw||skyHeight!==ph;
    // The slow aurora can reuse frames; retain full spatial detail for refraction.
    if(resizeSky || Math.abs(seconds-lastSkyTime)>=1/24) {
      gl.bindFramebuffer(gl.FRAMEBUFFER,target);
      if(resizeSky){
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,pw,ph,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
        skyWidth=pw;skyHeight=ph;
      }
      gl.bindTexture(gl.TEXTURE_2D,null);
      gl.viewport(0,0,pw,ph);
      gl.uniform1f(u.seconds,seconds);
      gl.uniform1f(u.radius,-1);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.bindTexture(gl.TEXTURE_2D,texture);
      lastSkyTime=seconds;
    }
    gl.viewport(0,0,pw,ph);
    gl.uniform1f(u.scale,ratio);
    gl.uniform2f(u.lightOffset,light.x,light.y);
    gl.uniform1f(u.radius,0);
    gl.uniform4f(u.bounds,0,0,width,height);
    gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    for(const o of orbs){
      const r=o.renderRadius, margin=r*1.42;
      const cx=o.cx+offsetX,cy=o.cy+offsetY;
      gl.uniform2f(u.center,cx,cy);
      gl.uniform1f(u.radius,r);
      gl.uniform1f(u.contact,o.lift);
      gl.uniform3fv(u.tint,o.tint);
      gl.uniform4f(u.bounds,cx-margin,cy-margin,2*margin,2*margin);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
    }
  };
}
