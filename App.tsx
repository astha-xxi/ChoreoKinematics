import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, AudioLines, Camera, CircleStop, Download, Eye, LayoutGrid, Music2, Play, Save, ShieldCheck, Sparkles, Users, Video, Volume2 } from "lucide-react";
import StageView from "./StageView";
import MetricCard from "./MetricCard";
import MovementAnalysis from "./MovementAnalysis";
import { getPoseLandmarker,extractPoseFrame,extractTrackedPerformers } from "./pose";
import { angularVelocity,jointMetrics,smoothFrames } from "./kinematics";
import { analyzeAudio,type BeatEvent } from "./audio";
import { loadFormations,saveFormation } from "./storage";
import { normalizePoseFrames } from "./frameData";
import { downloadText } from "./dataExport";
import type { CoordinateSpace, Dancer,Formation,Point3,PoseFrame,FormationType,Performer } from "./types";
import { createPerformers, PALETTE } from "./ensemble";
import { applyFormation } from "./formations";
import { assignPositions } from "./assignment";
import { planPaths } from "./paths";
import { analyzeSpacing } from "./spatial";
import { benchmarkSizes } from "./benchmark";

const initialDancers:Dancer[]=[{id:"1",name:"Dancer 1",x:2,z:2,color:PALETTE[0]},{id:"2",name:"Dancer 2",x:4,z:2,color:PALETTE[1]},{id:"3",name:"Dancer 3",x:3,z:3.5,color:PALETTE[2]}];
type Tab="technique"|"analysis"|"formations"|"ensemble"|"accessibility";
export default function App(){
  const [tab,setTab]=useState<Tab>("technique");
  const [status,setStatus]=useState("Camera not started");
  const [running,setRunning]=useState(false);
  const [landmarks,setLandmarks]=useState<Point3[]>([]);
  const [frames,setFrames]=useState<PoseFrame[]>([]);
  const [metrics,setMetrics]=useState<ReturnType<typeof jointMetrics>>(null);
  const [velocity,setVelocity]=useState<number|null>(null);
  const [dancers,setDancers]=useState<Dancer[]>(initialDancers);
  const [ensembleSize,setEnsembleSize]=useState(18);
  const [formationType,setFormationType]=useState<FormationType>("grid");
  const [minimumSpacing,setMinimumSpacing]=useState(0.9);
  const [benchmarkRows,setBenchmarkRows]=useState<Array<Record<string, number | null>>>([]);
  const [formations,setFormations]=useState<Formation[]>(loadFormations);
  const [formationName,setFormationName]=useState("New formation");
  const [selectedDancer,setSelectedDancer]=useState("1");
  const [audioName,setAudioName]=useState("");
  const [beats,setBeats]=useState<BeatEvent[]>([]);
  const [audioUrl,setAudioUrl]=useState("");
  const [audioPlaying,setAudioPlaying]=useState(false);
  const [beatFlash,setBeatFlash]=useState(true);
  const [sonify,setSonify]=useState(false);
  const [highContrast,setHighContrast]=useState(false);
  const [theme,setTheme]=useState<"temple"|"rehearsal">("temple");
  const [beatOn,setBeatOn]=useState(false);
  const videoRef=useRef<HTMLVideoElement>(null);
  const streamRef=useRef<MediaStream|null>(null);
  const rafRef=useRef<number>(0);
  const audioRef=useRef<HTMLAudioElement>(null);
  const previousMetricRef=useRef<{angle:number;timestamp:number}|null>(null);
  const lastCoordinateSpaceRef=useRef<CoordinateSpace>("world");
  const lastBeatRef=useRef(-1);

  const stopCamera=useCallback(()=>{cancelAnimationFrame(rafRef.current);streamRef.current?.getTracks().forEach(t=>t.stop());streamRef.current=null;setRunning(false);setStatus("Camera stopped");},[]);
  const changeTab=(next:Tab)=>{if(next!==tab&&running)stopCamera();setTab(next)};
  const detect=useCallback(async()=>{
    const video=videoRef.current;if(!video||!streamRef.current)return;
    if(video.readyState<2){rafRef.current=requestAnimationFrame(detect);return}
    try{
      const task=await getPoseLandmarker();
      if(!streamRef.current)return;
      const result=task.detectForVideo(video,performance.now());
      const observedAt=performance.timeOrigin+performance.now();
      const extracted=extractPoseFrame(result,observedAt);
      const trackedPoses=extractTrackedPerformers(result,observedAt);
      const hasPose=extracted.landmarks.some(point=>point.valid);
      const frame=hasPose?extracted:{...extracted,coordinateSpace:lastCoordinateSpaceRef.current};
      const points=frame.landmarks;
      if(hasPose){
        lastCoordinateSpaceRef.current=frame.coordinateSpace;
        const m=jointMetrics(points);
        setLandmarks(points);setMetrics(m);
        if(m&&Number.isFinite(m.leftKnee)){
          const previous=previousMetricRef.current;
          const nextVelocity=angularVelocity(previous?.angle,m.leftKnee,frame.timestamp-(previous?.timestamp??frame.timestamp));
          setVelocity(Number.isFinite(nextVelocity)?nextVelocity:null);
          previousMetricRef.current={angle:m.leftKnee,timestamp:frame.timestamp};
          if(sonify){/* sonification is scheduled from the effect below */}}
        else setVelocity(null);
        setStatus(`${trackedPoses.length>1?`${trackedPoses.length} detected poses · `:""}Tracking ${points.filter(point=>point.valid&&Math.min(point.visibility,point.presence)>=.5).length}/33 landmarks`);
      }else{
        setLandmarks(points);setMetrics(null);setVelocity(null);previousMetricRef.current=null;
        setStatus("No pose visible. Reframe the camera and keep the full body in view.");
      }
      setFrames(old=>[...old,frame].slice(-900));
    }catch(e){
      setStatus("Pose tracking error. Check model/network access, then restart the camera.");
      console.error(e);
      streamRef.current?.getTracks().forEach(track=>track.stop());
      streamRef.current=null;
      setRunning(false);
    }
    if(streamRef.current)rafRef.current=requestAnimationFrame(detect);
  },[sonify]);
  const startCamera=async()=>{
    try{
      setStatus("Requesting camera permission…");
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:1280},height:{ideal:720}},audio:false});
      streamRef.current=stream;if(videoRef.current){videoRef.current.srcObject=stream;await videoRef.current.play();}
      setRunning(true);setStatus("Camera ready");rafRef.current=requestAnimationFrame(detect);
    }catch{
      streamRef.current?.getTracks().forEach(track=>track.stop());
      streamRef.current=null;
      setRunning(false);
      setStatus("Camera unavailable. Allow camera access and use HTTPS or localhost.");
    }
  };
  useEffect(()=>()=>{cancelAnimationFrame(rafRef.current);streamRef.current?.getTracks().forEach(t=>t.stop());if(audioUrl)URL.revokeObjectURL(audioUrl)},[audioUrl]);
  useEffect(()=>{
    if(!sonify||!metrics)return;
    const ctx=new AudioContext(),osc=ctx.createOscillator(),gain=ctx.createGain();
    osc.frequency.value=220+Math.max(0,Math.min(1,metrics.leftExtension))*440;gain.gain.value=.035;
    osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.08);
    return()=>{void ctx.close()};
  },[sonify,metrics?.leftExtension]);

  const loadAudio=async(file?:File)=>{
    if(!file)return;
    try{const result=await analyzeAudio(file);setBeats(result.beats);setAudioName(file.name);if(audioUrl)URL.revokeObjectURL(audioUrl);setAudioUrl(URL.createObjectURL(file));}
    catch{alert("This audio file could not be decoded by the browser.");}
  };
  const saveCurrentFormation=()=>{
    const f:Formation={id:crypto.randomUUID(),name:formationName,dancers,updatedAt:Date.now()};
    saveFormation(f);setFormations(loadFormations());
  };
  const generateEnsemble=()=>{
    const performers=createPerformers(ensembleSize);
    const stage={width:8,depth:6,margin:0.5};
    const generated=applyFormation(performers,{
      count:ensembleSize,type:formationType,stage,spacing:minimumSpacing,
      center:{x:4,z:3},orientation:0,symmetric:true,groupCount:1,
    });
    const assigned=assignPositions(generated.map((p,index)=>({...p,x:0.8+(index%5)*1.25,z:0.8+Math.floor(index/5)*1.05})),generated.map(p=>({x:p.targetX,z:p.targetZ})));
    setDancers(assigned.performers.map(p=>({id:p.id,name:p.name,x:p.targetX,z:p.targetZ,color:p.color})));
  };
  const runBenchmark=()=>{
    const rows=benchmarkSizes([5,10,18,25,30,40,50,75,100],(size)=>{
      const performers=createPerformers(size);
      const generated=applyFormation(performers,{count:size,type:"grid",stage:{width:20,depth:16,margin:0.5},spacing:1,center:{x:10,z:8},orientation:0,symmetric:true});
      return generated;
    },(size,performers)=>{
      const startFormation=performance.now();
      const formation=applyFormation(createPerformers(size),{count:size,type:"grid",stage:{width:20,depth:16,margin:0.5},spacing:1,center:{x:10,z:8},orientation:0,symmetric:true});
      const formationMs=performance.now()-startFormation;
      const startAssignment=performance.now();
      const assigned=assignPositions(formation.map(p=>({...p,x:(p.id.length%5),z:0.5+(p.id.length%7)})),formation.map(p=>({x:p.targetX,z:p.targetZ})));
      const assignmentMs=performance.now()-startAssignment;
      const startPath=performance.now();
      const paths=planPaths(assigned.performers,8000,{width:20,depth:16,margin:0.5},1);
      const pathMs=performance.now()-startPath;
      const startCollision=performance.now();
      const conflicts=analyzeSpacing(assigned.performers,1);
      const collisionMs=performance.now()-startCollision;
      const startSimulation=performance.now();
      for(let i=0;i<paths.length;i++) void paths[i].samples.length;
      const simulationMs=performance.now()-startSimulation;
      return {formationMs,assignmentMs,pathMs,collisionMs,simulationMs,unresolvedConflicts:conflicts.length};
    });
    setBenchmarkRows(rows);
  };
  const exportSession=()=>{
    downloadText("choreokinematics-pose-session.json",JSON.stringify({
      format:"choreokinematics-pose-v1",
      metadata:{createdAt:new Date().toISOString(),units:"coordinate convention is specified per frame",smoothingWindowSamples:5},
      frames:smoothFrames(frames)
    },null,2),"application/json");
  };
  const spacingIssues=useMemo(()=>{
    const issues:string[]=[];for(let i=0;i<dancers.length;i++)for(let j=i+1;j<dancers.length;j++){
      const d=Math.hypot(dancers[i].x-dancers[j].x,dancers[i].z-dancers[j].z);
      if(d<.9)issues.push(`${dancers[i].name} / ${dancers[j].name}: ${d.toFixed(1)}m spacing`);
    }return issues;
  },[dancers]);
  const ensembleConflicts=useMemo(()=>analyzeSpacing(dancers,minimumSpacing,"current"),[dancers,minimumSpacing]);
  const currentBeat=beats.length?beats.reduce((best,b)=>Math.abs(b.time-(audioRef.current?.currentTime??0))<Math.abs(best.time-(audioRef.current?.currentTime??0))?b:best):null;
  const handleAudioTime=()=>{
    const t=audioRef.current?.currentTime??0;
    const idx=beats.findIndex(b=>Math.abs(b.time-t)<.055);
    setBeatOn(idx>=0 && idx!==lastBeatRef.current);if(idx>=0)lastBeatRef.current=idx;
  };
  const updateDancer=(id:string,patch:Partial<Dancer>)=>setDancers(ds=>ds.map(d=>d.id===id?{...d,...patch}:d));
  const importPose=(e:React.ChangeEvent<HTMLInputElement>)=>{
    const file=e.target.files?.[0];if(!file)return;
    file.text().then(t=>{try{const data=JSON.parse(t);if(data.format!=="choreokinematics-pose-v1"||!Array.isArray(data.frames))throw Error();const imported=normalizePoseFrames(data.frames);setFrames(imported);alert("Pose sequence imported locally. Legacy coordinate conventions are marked unknown.");}catch{alert("That file is not a supported ChoreoKinematics pose export.");}});
  };
  return <main className={`${highContrast?"app high-contrast":"app"} theme-${theme}`}>
    <header className="topbar"><div className="brand-mark" aria-label="ChoreoKinematics geometric dance mark"><span className="brand-glyph"><i/><i/><i/></span></div><div><div className="brand">CHOREOKINEMATICS</div><div className="subbrand">MOVEMENT INTELLIGENCE STUDIO <span>• BETA 0.1</span></div></div><div className="top-spacer"/><button className="theme-toggle" type="button" aria-label={`Switch to ${theme==="temple"?"rehearsal":"temple"} theme`} onClick={()=>setTheme(theme==="temple"?"rehearsal":"temple")}><span/> {theme==="temple"?"Temple":"Rehearsal"}</button><div className="privacy"><ShieldCheck size={15}/> LOCAL PROCESSING</div></header>
    <section className="hero"><div><div className="eyebrow">DANCE × ENGINEERING × DESIGN</div><h1>Make every movement<br/><i>mean something.</i></h1><p>A private rehearsal workspace for technique analysis, musical timing, and spatial choreography.</p></div><div className="hero-stats"><div><strong>33</strong><span>POSE LANDMARKS</span></div><div><strong>3D</strong><span>STAGE VIEW</span></div><div><strong>0</strong><span>VIDEO UPLOADS</span></div></div></section>
    <nav className="tabs">
      <button aria-pressed={tab==="technique"} className={tab==="technique"?"active":""} onClick={()=>changeTab("technique")}><Activity size={16}/> Technique Lab</button>
      <button aria-pressed={tab==="analysis"} className={tab==="analysis"?"active":""} onClick={()=>changeTab("analysis")}><Sparkles size={16}/> Movement Analysis</button>
      <button aria-pressed={tab==="formations"} className={tab==="formations"?"active":""} onClick={()=>changeTab("formations")}><LayoutGrid size={16}/> Stage & Formations</button>
      <button aria-pressed={tab==="ensemble"} className={tab==="ensemble"?"active":""} onClick={()=>changeTab("ensemble")}><Users size={16}/> Ensemble Coordination</button>
      <button aria-pressed={tab==="accessibility"} className={tab==="accessibility"?"active":""} onClick={()=>changeTab("accessibility")}><Eye size={16}/> Access Modes</button>
    </nav>
    {tab==="technique"&&<section className="workspace">
      <div className="section-heading"><div><span className="eyebrow">01 / LIVE CAPTURE</span><h2>Technique lab</h2></div><div className="status"><span className={running?"dot live":"dot"}/>{status}</div></div>
      <div className="capture-grid">
        <div className="panel camera-panel"><div className="panel-head"><span><Camera size={15}/> CAMERA FEED</span><span className="tiny-tag">ON-DEVICE</span></div><div className="camera-box"><video ref={videoRef} playsInline muted/><div className="camera-overlay">{!running&&<div className="camera-empty"><Video size={34}/><span>Camera preview appears here</span><small>Your video stays on this device</small></div>}{beatOn&&beatFlash&&<div className="beat-flash">BEAT</div>}</div></div><div className="camera-actions"><button className="primary" onClick={running?stopCamera:startCamera}>{running?<><CircleStop size={15}/> Stop camera</>:<><Camera size={15}/> Start camera</>}</button><span className="muted">{frames.length} frames captured in this session</span></div><p className="note">Switching workspaces stops the camera; captured pose frames remain in this session.</p></div>
        <div className="panel skeleton-panel"><div className="panel-head"><span><Sparkles size={15}/> POSE VIEW</span><span className="tiny-tag">{frames[frames.length-1]?.coordinateSpace==="world"?"ESTIMATED WORLD LANDMARKS":frames[frames.length-1]?.coordinateSpace==="normalized-image"?"NORMALIZED IMAGE LANDMARKS":"LEGACY COORDINATES"}</span></div><StageView landmarks={landmarks} dancers={[]} mode="pose" coordinateSpace={frames[frames.length-1]?.coordinateSpace} theme={theme} highContrast={highContrast}/><div className="view-foot">Amber landmarks are below the confidence threshold • Not laboratory motion capture</div></div>
      </div>
      <div className="metrics-grid">
        <MetricCard label="LEFT KNEE ANGLE" value={metrics&&Number.isFinite(metrics.leftKnee)?metrics.leftKnee.toFixed(1):"—"} unit={metrics&&Number.isFinite(metrics.leftKnee)?"°":""} hint="3-point joint angle"/>
        <MetricCard label="RIGHT KNEE ANGLE" value={metrics&&Number.isFinite(metrics.rightKnee)?metrics.rightKnee.toFixed(1):"—"} unit={metrics&&Number.isFinite(metrics.rightKnee)?"°":""} hint="3-point joint angle"/>
        <MetricCard label="LEFT KNEE ANGULAR VELOCITY" value={velocity===null?"—":velocity.toFixed(1)} unit={velocity===null?"":"°/s"} hint="Frame-to-frame estimate"/>
        <MetricCard label="BALANCE PROXY" value={metrics?metrics.stabilityProxy.toFixed(3):"—"} unit={frames[frames.length-1]?.coordinateSpace==="world"?"m*":"coord.*"} hint="COM proxy to ankle midpoint"/>
      </div>
      <div className="lower-grid">
        <div className="panel"><div className="panel-head"><span><Activity size={15}/> ALIGNMENT INDICATORS</span><span className="tiny-tag">LIVE ESTIMATES</span></div>
          <div className="indicator-list"><Indicator label="Shoulder line tilt" value={metrics&&Number.isFinite(metrics.shoulderTilt)?`${metrics.shoulderTilt.toFixed(1)}°`:"—"}/><Indicator label="Hip line tilt" value={metrics&&Number.isFinite(metrics.hipTilt)?`${metrics.hipTilt.toFixed(1)}°`:"—"}/><Indicator label="Left arm extension" value={metrics&&Number.isFinite(metrics.leftExtension)?metrics.leftExtension.toFixed(2):"—"}/><Indicator label="Right arm extension" value={metrics&&Number.isFinite(metrics.rightExtension)?metrics.rightExtension.toFixed(2):"—"}/></div>
          <p className="note">*Balance is a simplified geometric proxy. These values are not clinical or injury-risk scores.</p></div>
        <div className="panel"><div className="panel-head"><span><Sparkles size={15}/> MOVEMENT COMPARISON</span><span className="tiny-tag">MULTIVARIATE DTW</span></div>
          <p className="note">Author references, select joint-angle or trajectory features, replay aligned frames, and inspect local differences in the Movement Analysis workspace.</p>
          <button className="secondary" onClick={()=>changeTab("analysis")}>Open Movement Analysis</button></div>
      </div>
      <div className="panel audio-panel"><div className="panel-head"><span><Music2 size={15}/> MUSIC & BEAT SYNC</span><span className="tiny-tag">WEB AUDIO</span></div>
        <div className="audio-content"><label className="upload-button"><Music2 size={15}/> Load audio file<input type="file" accept="audio/*" onChange={e=>loadAudio(e.target.files?.[0])}/></label><div className="audio-info">{audioName||"No audio loaded"}<small>{beats.length?`${beats.length} candidate accents detected`:"Energy-onset beat estimation"}</small></div>{audioUrl&&<audio ref={audioRef} src={audioUrl} controls onTimeUpdate={handleAudioTime} onPlay={()=>setAudioPlaying(true)} onPause={()=>setAudioPlaying(false)}/>}</div>
        <div className="beat-track">{Array.from({length:60},(_,i)=><span key={i} style={{height:`${beats[i]?Math.min(100,22+beats[i].strength*900):8}%`}} className={beats[i]?"accent":""}/>)}</div><p className="note">Audio is decoded locally. Beat positions are approximate onset candidates; output latency is device-dependent and is not guaranteed to be millisecond-accurate.</p>
      </div>
      <div className="utility-row"><button className="secondary" onClick={exportSession}><Download size={14}/> Export anonymized pose JSON</button><label className="secondary file-label"><Download size={14}/> Import pose JSON<input type="file" accept=".json,application/json" onChange={importPose}/></label><button className="secondary" onClick={()=>{setFrames([]);setLandmarks([]);setMetrics(null);setVelocity(null);previousMetricRef.current=null}}>Clear current capture</button></div>
    </section>}
    {tab==="analysis"&&<MovementAnalysis frames={frames} theme={theme} highContrast={highContrast}/>}
    {tab==="formations"&&<section className="workspace"><div className="section-heading"><div><span className="eyebrow">03 / SPATIAL DESIGN</span><h2>Stage & formations</h2></div><span className="tiny-tag">TOP-DOWN COORDINATES • METERS</span></div>
      <div className="formation-grid"><div className="panel stage-panel"><div className="panel-head"><span><LayoutGrid size={15}/> 3D STAGE PREVIEW</span><span className="tiny-tag">AUDIENCE VIEW</span></div><StageView landmarks={[]} dancers={dancers} mode="stage" conflicts={ensembleConflicts} selectedId={selectedDancer} theme={theme} highContrast={highContrast}/><div className="view-foot">Red lines show current spacing conflicts • Front of stage is marked by the gold arrow</div></div>
      <div className="panel dancer-panel"><div className="panel-head"><span><Users size={15}/> DANCER PLACEMENT</span><span className="tiny-tag">{dancers.length} DANCERS</span></div>
        <div className="dancer-list">{dancers.map(d=><button key={d.id} className={selectedDancer===d.id?"dancer-row selected":"dancer-row"} onClick={()=>setSelectedDancer(d.id)}><i style={{background:d.color}}/><span>{d.name}</span><small>x {d.x.toFixed(1)} / z {d.z.toFixed(1)}</small></button>)}</div>
        {dancers.filter(d=>d.id===selectedDancer).map(d=><div className="placement-controls" key={d.id}><label>{d.name} · X position <b>{d.x.toFixed(1)}m</b></label><input type="range" min="0" max="8" step=".1" value={d.x} onChange={e=>updateDancer(d.id,{x:Number(e.target.value)})}/><label>Z position <b>{d.z.toFixed(1)}m</b></label><input type="range" min="0" max="6" step=".1" value={d.z} onChange={e=>updateDancer(d.id,{z:Number(e.target.value)})}/></div>)}
        <div className="button-row"><button className="secondary" onClick={()=>setDancers(ds=>[...ds,{id:crypto.randomUUID(),name:`Dancer ${ds.length+1}`,x:4,z:3,color:PALETTE[ds.length%PALETTE.length]}])}>+ Add dancer</button><button className="secondary" onClick={()=>setDancers(initialDancers)}>Reset</button></div>
        <label className="field-label">Formation name</label><input value={formationName} onChange={e=>setFormationName(e.target.value)}/><button className="primary full" onClick={saveCurrentFormation}><Save size={14}/> Save formation locally</button>
      </div></div>
      <div className="panel spacing-panel"><div className="panel-head"><span><ShieldCheck size={15}/> SPACING CHECK</span><span className={spacingIssues.length?"warning-tag":"tiny-tag"}>{spacingIssues.length?`${spacingIssues.length} CLOSE PAIRS`:"NO CLOSE PAIRS"}</span></div>{spacingIssues.length?spacingIssues.map(s=><div className="warning-line" key={s}>{s} <small>Suggested minimum spacing: 0.9m</small></div>):<p className="success-line">All current dancer markers are at least 0.9m apart. This is a simplified 2D spacing check.</p>}</div>
      <div className="panel"><div className="panel-head"><span>LOCAL FORMATION LIBRARY</span><span className="tiny-tag">{formations.length} SAVED</span></div><div className="formation-library">{formations.length?formations.map(f=><button key={f.id} onClick={()=>setDancers(f.dancers)}><strong>{f.name}</strong><small>{f.dancers.length} dancers · {new Date(f.updatedAt).toLocaleDateString()}</small></button>):<span className="muted">Save a formation to build your library.</span>}</div></div>
    </section>}
    {tab==="ensemble"&&<section className="workspace"><div className="section-heading"><div><span className="eyebrow">ENSEMBLE / MULTI-AGENT</span><h2>Ensemble coordination</h2></div><span className="tiny-tag">{dancers.length} PERFORMERS</span></div>
      <div className="formation-grid"><div className="panel stage-panel"><div className="panel-head"><span><LayoutGrid size={15}/> VIRTUAL STAGE</span><span className="tiny-tag">INSTANCED RENDERING</span></div><StageView landmarks={[]} dancers={dancers} mode="stage" conflicts={ensembleConflicts} selectedId={selectedDancer} theme={theme} highContrast={highContrast}/><div className="view-foot">Geometric visibility estimate • red lines indicate spatial conflicts</div></div>
      <div className="panel dancer-panel"><div className="panel-head"><span><Users size={15}/> ENSEMBLE CONTROLS</span><span className="tiny-tag">1–100+</span></div>
        <label className="field-label">Number of performers</label><input type="number" min="1" max="1000" value={ensembleSize} onChange={e=>setEnsembleSize(Math.max(1,Math.min(1000,Number(e.target.value)||1)))}/>
        <label className="field-label">Formation type</label><select value={formationType} onChange={e=>setFormationType(e.target.value as FormationType)}>{(["rows","columns","grid","diagonal","circle","concentric-circles","arc","v","symmetrical","asymmetrical","custom","multi-group"] as FormationType[]).map(type=><option key={type} value={type}>{type}</option>)}</select>
        <label className="field-label">Minimum spacing <b>{minimumSpacing.toFixed(1)}m</b></label><input type="range" min=".3" max="2" step=".1" value={minimumSpacing} onChange={e=>setMinimumSpacing(Number(e.target.value))}/>
        <div className="button-row"><button className="primary" onClick={generateEnsemble}><LayoutGrid size={14}/> Generate formation</button><button className="secondary" onClick={runBenchmark}>Run benchmark</button></div>
        <div className="success-line">{ensembleConflicts.length} current conflict{ensembleConflicts.length===1?"":"s"} · {dancers.length} performers rendered</div>
        <div className="dancer-list">{dancers.slice(0,50).map(d=><button key={d.id} className={selectedDancer===d.id?"dancer-row selected":"dancer-row"} onClick={()=>setSelectedDancer(d.id)}><i style={{background:d.color}}/><span>{d.name}</span><small>x {d.x.toFixed(1)} / z {d.z.toFixed(1)}</small></button>)}</div>
      </div></div>
      <div className="panel spacing-panel"><div className="panel-head"><span>PERFORMANCE BENCHMARK</span><span className="tiny-tag">DETERMINISTIC</span></div>
        {benchmarkRows.length?<div className="formation-library">{benchmarkRows.map(row=><button key={String(row.size)}><strong>{row.size} performers</strong><small>formation {Number(row.formationMs).toFixed(2)}ms · assignment {Number(row.assignmentMs).toFixed(2)}ms · paths {Number(row.pathMs).toFixed(2)}ms · collisions {Number(row.collisionMs).toFixed(2)}ms · conflicts {row.unresolvedConflicts}</small></button>)}</div>:<p className="note">Run benchmarks for 5, 10, 18, 25, 30, 40, 50, 75, and 100 performers. Browser frame rate and heap memory can vary.</p>}
      </div>
    </section>}
    {tab==="accessibility"&&<section className="workspace"><div className="section-heading"><div><span className="eyebrow">04 / INCLUSIVE INTERACTION</span><h2>Access modes</h2></div><span className="tiny-tag">PERSONALIZE FEEDBACK</span></div>
      <div className="access-grid"><div className="panel access-card"><div className="access-icon"><Eye/></div><h3>High-contrast interface</h3><p>Increase contrast for labels, panels, and status indicators.</p><Toggle checked={highContrast} onChange={setHighContrast} label="Enable high contrast"/></div>
      <div className="panel access-card"><div className="access-icon"><AudioLines/></div><h3>Visual beat flash</h3><p>Show a large visual cue when playback reaches a detected beat candidate.</p><Toggle checked={beatFlash} onChange={setBeatFlash} label="Enable visual beat flash"/></div>
      <div className="panel access-card"><div className="access-icon"><Volume2/></div><h3>Joint-height sonification</h3><p>Play a brief tone whose pitch changes with the left wrist's height estimate.</p><Toggle checked={sonify} onChange={setSonify} label="Enable sonification"/></div></div>
      <div className="panel"><div className="panel-head"><span><ShieldCheck size={15}/> PRIVACY & CONSENT</span><span className="tiny-tag">BY DESIGN</span></div><ul className="privacy-list"><li>Camera frames are processed in-browser and are not uploaded by this app.</li><li>Only skeletal coordinates are retained in the current session unless you save or export them.</li><li>Ask permission before capturing or analyzing another dancer, especially minors.</li><li>Use a personal device or clear local browser storage after a shared-studio session.</li></ul></div>
    </section>}
    <footer><span>CHOREOKINEMATICS / PROTOTYPE 0.1</span><span>BUILT FOR MOVEMENT, DESIGNED FOR PRIVACY</span></footer>
  </main>;
}
function Indicator({label,value}:{label:string;value:string}){return <div className="indicator"><span>{label}</span><strong>{value}</strong></div>}
function Toggle({checked,onChange,label}:{checked:boolean;onChange:(v:boolean)=>void;label:string}){return <label className="toggle"><span>{label}</span><input type="checkbox" checked={checked} onChange={e=>onChange(e.target.checked)}/><i/></label>}
