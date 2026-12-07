export function wavBlob(pcm,sampleRate) {
  const buffer=new ArrayBuffer(44+pcm.length*2),view=new DataView(buffer);
  const text=(offset,value)=>{for(let i=0;i<value.length;i++) view.setUint8(offset+i,value.charCodeAt(i));};
  text(0,'RIFF');view.setUint32(4,36+pcm.length*2,true);text(8,'WAVE');text(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,pcm.length*2,true);
  for(let i=0;i<pcm.length;i++) view.setInt16(44+i*2,Math.max(-1,Math.min(1,pcm[i]))*32767,true);
  return new Blob([buffer],{type:'audio/wav'});
}

export async function decodeFile(file) {
  if(file.size>20*1024*1024) throw new Error('Choose an audio file smaller than 20 MB.');
  const context=new AudioContext();
  try {
    const buffer=await context.decodeAudioData(await file.arrayBuffer());
    if(buffer.duration<3 || buffer.duration>45) throw new Error('Choose a recording between 3 and 45 seconds long.');
    const pcm=new Float32Array(buffer.length);
    for(let channel=0;channel<buffer.numberOfChannels;channel++) {
      const data=buffer.getChannelData(channel);
      for(let i=0;i<pcm.length;i++) pcm[i]+=data[i]/buffer.numberOfChannels;
    }
    return {pcm,sampleRate:buffer.sampleRate,blob:wavBlob(pcm,buffer.sampleRate)};
  } catch(error) {
    if(error.name==='EncodingError') throw new Error('This audio format could not be decoded. Try a PCM WAV file.');
    throw error;
  } finally {await context.close();}
}

export async function startCapture(onProgress) {
  if(!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone recording needs localhost or HTTPS in a supported browser. You can upload a WAV instead.');
  let stream,context;
  try {
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});
    context=new AudioContext();
    await context.resume();
    await context.audioWorklet.addModule('/recorder-worklet.js');
    const source=context.createMediaStreamSource(stream),node=new AudioWorkletNode(context,'pulse-recorder'),mute=context.createGain();
    mute.gain.value=0;source.connect(node);node.connect(mute);mute.connect(context.destination);
    const chunks=[];let length=0,stopped=false,lastProgress=0;
    node.port.onmessage=event=>{
      if(stopped) return;
      chunks.push(event.data);length+=event.data.length;
      if(length/context.sampleRate-lastProgress>=.1){let power=0;for(const x of event.data)power+=x*x;lastProgress=length/context.sampleRate;onProgress(Math.min(30,lastProgress),Math.sqrt(power/event.data.length));}
    };
    return {stop:async()=>{
      if(stopped) return null;
      stopped=true;node.disconnect();source.disconnect();stream.getTracks().forEach(track=>track.stop());
      const rate=context.sampleRate;await context.close();
      const pcm=new Float32Array(Math.min(length,Math.floor(30*rate)));let offset=0;
      for(const chunk of chunks) {const count=Math.min(chunk.length,pcm.length-offset);if(count<=0) break;pcm.set(chunk.subarray(0,count),offset);offset+=count;}
      return {pcm,sampleRate:rate,blob:wavBlob(pcm,rate)};
    }};
  } catch(error) {
    stream?.getTracks().forEach(track=>track.stop());
    if(context && context.state!=='closed') await context.close();
    if(error.name==='NotAllowedError') throw new Error('Microphone permission was denied. Allow it in your browser, or upload a recording.');
    if(error.name==='NotFoundError') throw new Error('No microphone was found. Connect one or upload a WAV recording.');
    throw error;
  }
}
