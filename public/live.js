import {wavBlob} from './audio.js';

// Nonoverlapping bounded windows; backpressure never silently drops a segment.
export async function listen({onLevel,onWindow,onError,seconds=4,deviceId=''}) {
  if(!isSecureContext||!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires HTTPS on your phone. Open Phones on the desktop for the secure phone setup.');
  let stream,context,node,source,mute,stopped=false,busy=false,queued=[],length=0,elapsed=0,lastLevel=0,wake;
  try {
    stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false,...(deviceId?{deviceId:{exact:deviceId}}:{})},video:false});
    context=new AudioContext();await context.resume();await context.audioWorklet.addModule('/recorder-worklet.js');
    source=context.createMediaStreamSource(stream);node=new AudioWorkletNode(context,'pulse-recorder');mute=context.createGain();mute.gain.value=0;
    source.connect(node);node.connect(mute);mute.connect(context.destination);
    try {wake=await navigator.wakeLock?.request('screen');} catch {/* A denied wake lock does not prevent foreground listening. */}
    const stop=async()=>{
      if(stopped) return;stopped=true;node.port.onmessage=null;node.disconnect();source.disconnect();stream.getTracks().forEach(t=>t.stop());
      await wake?.release().catch(()=>{});if(context.state!=='closed') await context.close();queued=[];length=0;
    };
    stream.getAudioTracks()[0].addEventListener('ended',()=>{if(!stopped){stop().then(()=>onError(new Error('The microphone disconnected. Monitoring has stopped.')));}});
    context.addEventListener('statechange',()=>{if(context.state==='suspended'&&!stopped) stop().then(()=>onError(new Error('The browser paused the microphone. Keep this page open, then restart listening.')));});
    node.port.onmessage=async event=>{
      if(stopped) return;
      const data=event.data;elapsed+=data.length/context.sampleRate;
      // Meter updates at 10 Hz; every PCM sample still reaches the sound model.
      if(elapsed-lastLevel>=.1){let power=0,peak=0;for(const value of data){power+=value*value;peak=Math.max(peak,Math.abs(value));}onLevel({rms:Math.sqrt(power/data.length),peak,elapsed,rate:context.sampleRate});lastLevel=elapsed;}
      queued.push(data);length+=data.length;
      const target=Math.round((typeof seconds==='function'?seconds():seconds)*context.sampleRate);
      if(length>=target&&!busy) {
        busy=true;
        const all=new Float32Array(length);let offset=0;for(const chunk of queued){all.set(chunk,offset);offset+=chunk.length;}
        const pcm=all.slice(0,target),remaining=all.slice(target);queued=remaining.length?[remaining]:[];length=remaining.length;
        try {await onWindow({pcm,sampleRate:context.sampleRate,blob:wavBlob(pcm,context.sampleRate)});}
        catch(error){await stop();onError(error);}
        finally{busy=false;}
      }
      if(length>target*3&&!stopped){await stop();onError(new Error('The server cannot keep up with audio. Monitoring stopped; check the connection before restarting.'));}
    };
    return {stop,settings:stream.getAudioTracks()[0].getSettings()};
  } catch(error) {
    stream?.getTracks().forEach(t=>t.stop());if(context&&context.state!=='closed') await context.close();
    if(error.name==='NotAllowedError') throw new Error('Microphone access was denied. Allow microphone access for this site, then start listening again.');
    if(error.name==='NotFoundError') throw new Error('No microphone is available on this device.');
    throw error;
  }
}
