import {useEffect,useState} from 'react';
import {syllorbit} from './syllorbit-api';

type Props={
  gpuAcceleration:boolean;
  onSetting:(patch:{gpuAcceleration?:boolean;checkForUpdates?:boolean})=>void;
  onMessage:(message:string)=>void;
};

const megabytes=(bytes?:number)=>typeof bytes==='number'?Math.round(bytes/1048576):0;

/** Settings panels for the optional GPU pack and the update check. */
export function SpeedAndUpdatePanels({gpuAcceleration,onSetting,onMessage}:Props){
  const [gpu,setGpu]=useState<GpuPackStatus|null>(null),[working,setWorking]=useState(false),[progress,setProgress]=useState('');

  useEffect(()=>{
    if(!window.flow.getGpuStatus)return;
    let live=true;
    void window.flow.getGpuStatus().then(status=>{if(live)setGpu(status)}).catch(()=>{});
    const off=window.flow.onGpuProgress?.(event=>{
      if(!live)return;
      setProgress(event.total?`${event.message} · ${megabytes(event.received)} of ${megabytes(event.total)} MB`:event.message);
    });
    return()=>{live=false;off?.()};
  },[]);

  async function install(){
    setWorking(true);setProgress('Starting…');
    try{setGpu(await window.flow.installGpuPack());setProgress('');onMessage('GPU pack installed. Your next dictation uses the graphics card.')}
    catch(error){setProgress('');onMessage(error instanceof Error?error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/,''):'Could not install the GPU pack')}
    finally{setWorking(false)}
  }

  async function remove(){
    setWorking(true);
    try{setGpu(await window.flow.removeGpuPack());onMessage('GPU pack removed')}
    catch{onMessage('Could not remove the GPU pack. Close any running transcription and try again.')}
    finally{setWorking(false)}
  }

  function terms(id:string){void syllorbit().openLink?.(id).catch(()=>onMessage('Could not open NVIDIA\'s terms'))}
  const device=gpu?.lastDevice==='cuda'?'Last transcription ran on the graphics card.':gpu?.lastDevice==='cpu'?'Last transcription ran on the processor.':'';

  return <>
    <article className="panel settings-panel"><div className="panel-heading"><div><p className="eyebrow">SPEED</p><h2>Graphics card</h2></div></div>
      <p>An NVIDIA graphics card can transcribe several times faster than the processor. It needs NVIDIA's libraries, downloaded once (about 1.2 GB).</p>
      <label className="control-label checkbox-setting"><span><input type="checkbox" aria-label="Use the graphics card" checked={gpuAcceleration} onChange={e=>onSetting({gpuAcceleration:e.target.checked})}/> Use the graphics card when possible</span><small>If the card or its libraries are missing, the processor is used instead.</small></label>
      <div className="model-actions">
        {gpu?.installed
          ?<button className="button button-secondary button-small" disabled={working} onClick={()=>void remove()}>Remove GPU pack</button>
          :<button className="button button-secondary button-small" disabled={working||!gpu} onClick={()=>void install()}>{working?'Downloading…':'Download GPU pack (about 1.2 GB)'}</button>}
      </div>
      {!gpu?.installed&&<p className="settings-note">The files come from NVIDIA. By downloading them you accept NVIDIA's licences: <button className="link-button" onClick={()=>terms('nvidia-cuda-terms')}>CUDA terms</button> and <button className="link-button" onClick={()=>terms('nvidia-cudnn-terms')}>cuDNN terms</button>.</p>}
      <small className="settings-note" role="status">{progress||(gpu?.installed?`GPU pack installed. ${device}`:`GPU pack not installed. ${device}`)}</small>
    </article>
  </>;
}
