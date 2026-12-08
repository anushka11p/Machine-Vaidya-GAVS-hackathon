export const THRESHOLD = 3.5;
const SPECTRAL_FLOOR=1e-3;
export const BAND_LABELS = ['Sound level', '0–125 Hz', '125–250 Hz', '250–500 Hz', '500–1k Hz', '1–2k Hz', '2–4k Hz', '4–8k Hz'];
const EDGES = [0, 125, 250, 500, 1000, 2000, 4000, 8000];
const median = values => {
  const v = [...values].sort((a,b) => a-b);
  return (v[Math.floor((v.length-1)/2)] + v[Math.floor(v.length/2)]) / 2;
};

function fft(real, imag) {
  const n = real.length;
  for(let i=1,j=0;i<n;i++) {
    let bit=n>>1;
    for(;j&bit;bit>>=1) j^=bit;
    j^=bit;
    if(i<j) { [real[i],real[j]]=[real[j],real[i]]; }
  }
  for(let size=2;size<=n;size*=2) {
    const angle=-2*Math.PI/size;
    for(let start=0;start<n;start+=size) {
      for(let k=0;k<size/2;k++) {
        const cos=Math.cos(angle*k),sin=Math.sin(angle*k),a=start+k,b=a+size/2;
        const tr=cos*real[b]-sin*imag[b],ti=sin*real[b]+cos*imag[b];
        real[b]=real[a]-tr; imag[b]=imag[a]-ti;
        real[a]+=tr; imag[a]+=ti;
      }
    }
  }
}

export function extractFeatures(pcm, sampleRate) {
  if(!Number.isFinite(sampleRate) || sampleRate<16000 || sampleRate>192000) throw new Error('Use audio sampled at 16–192 kHz.');
  const duration=pcm?.length/sampleRate;
  if(!Number.isFinite(duration) || duration<3 || duration>45.05) throw new Error('Record between 3 and 45 seconds of steady operation.');
  let sum=0,mean=0,peak=0,clipped=0;
  for(const sample of pcm) {
    if(!Number.isFinite(sample)) throw new Error('The recording contains invalid audio samples. Please record again.');
    sum+=sample*sample; mean+=sample;
    peak=Math.max(peak,Math.abs(sample));
    if(Math.abs(sample)>=0.99) clipped++;
  }
  mean/=pcm.length;
  const rms=Math.sqrt(Math.max(0,sum/pcm.length-mean*mean));
  if(rms<0.0005) throw new Error('Recording is too quiet. Move to the marked listening position and try again.');
  if(clipped/pcm.length>0.01) throw new Error('Audio is clipping. Move the microphone farther away and repeat.');
  const n=2048, spectrum=new Float64Array(n/2), bands=new Float64Array(7);
  // Limit FFT work on long clips; uniformly sample up to 96 windows across the entire pulse.
  const frames=Math.min(96,Math.floor(pcm.length/n));
  for(let f=0;f<frames;f++) {
    const start=Math.floor(f*(pcm.length-n)/Math.max(1,frames-1));
    const re=new Float64Array(n),im=new Float64Array(n);
    for(let j=0;j<n;j++) re[j]=(pcm[start+j]-mean)*(0.5-0.5*Math.cos(2*Math.PI*j/(n-1)));
    fft(re,im);
    for(let j=1;j<n/2;j++) spectrum[j]+=(re[j]*re[j]+im[j]*im[j])/frames;
  }
  let dominant=1;
  for(let j=1;j<spectrum.length;j++) {
    const hz=j*sampleRate/n;
    if(spectrum[j]>spectrum[dominant]) dominant=j;
    for(let b=0;b<7;b++) if(hz>=EDGES[b] && hz<EDGES[b+1]) {bands[b]+=spectrum[j];break;}
  }
  const total=bands.reduce((a,b)=>a+b,0)||1;
  const vector=[Math.log(Math.max(rms,1e-8)),...Array.from(bands,p=>Math.log(Math.max(p/total,SPECTRAL_FLOOR)))];
  const waveform=Array.from({length:80},(_,i)=>{
    const start=Math.floor(i*pcm.length/80),end=Math.floor((i+1)*pcm.length/80);
    let v=0; for(let j=start;j<end;j++) v+=pcm[j]*pcm[j];
    return Math.sqrt(v/(end-start));
  });
  return {vector,rms,peak,clipping:clipped/pcm.length,duration,dominantHz:Math.round(dominant*sampleRate/n),waveform};
}

export function validFeatures(features) {
  if(!features || !Array.isArray(features.vector) || features.vector.length!==8 || !features.vector.every(Number.isFinite)) throw new Error('Invalid audio feature vector. Record the pulse again.');
}

export function buildBaseline(features) {
  if(features.length<3) throw new Error('At least three normal pulse sessions are needed for a demo baseline.');
  features.forEach(validFeatures);
  const value=(f,i)=>i===0?f.vector[i]:Math.max(f.vector[i],Math.log(SPECTRAL_FLOOR));
  const center=Array.from({length:8},(_,i)=>median(features.map(f=>value(f,i))));
  // shortcut: fixed scale floor and threshold are demo heuristics; calibrate against held-out field recordings before deployment.
  const scale=center.map((m,i)=>Math.max(i===0?0.15:0.35,1.4826*median(features.map(f=>Math.abs(value(f,i)-m)))));
  return {center,scale,count:features.length};
}

export function scoreFeatures(features, baseline) {
  validFeatures(features);
  const deviations=features.vector.map((x,i)=>Math.min(20,Math.abs((i===0?x:Math.max(x,Math.log(SPECTRAL_FLOOR)))-baseline.center[i])/baseline.scale[i]));
  const sorted=[...deviations].sort((a,b)=>b-a);
  const score=Math.round((sorted[0]+sorted[1]+sorted[2])/3*100)/100;
  const index=deviations.indexOf(Math.max(...deviations));
  return {score,abnormal:score>=THRESHOLD,band:BAND_LABELS[index],deviations};
}
