const {app,BrowserWindow,Menu,Tray,nativeImage,ipcMain,session,systemPreferences,globalShortcut,screen,safeStorage,dialog,desktopCapturer,shell}=require('electron'); const fs=require('node:fs/promises');const fsSync=require('node:fs'); const path=require('node:path');const {spawn,execFile}=require('node:child_process');
const {readMicrophonePermissionStatus}=require('./microphone-permission.cjs');
const {createShortcutController}=require('./shortcut-controller.cjs');
const {createRecordingIndicator}=require('./recording-indicator.cjs');
const {resolveRecordingIndicatorPath}=require('./recording-indicator-path.cjs');
const {createHistoryStore}=require('./history-store.cjs');
const {createMeetingNotesStore}=require('./meeting-notes-store.cjs');
const {createMeetingNotesAI}=require('./meeting-notes-ai.cjs');

const {createMeetingJournal}=require('./meeting-journal.cjs');

const {createMeetingService}=require('./meeting-service.cjs');

const {registerMeetingIpc,viewNote}=require('./meeting-ipc.cjs');
const {createLook,createWritingTarget}=require('./writing-target.cjs');
const {createClearRecordingsOperation}=require('./clear-recordings.cjs');
const {saveImportedRecording}=require('./import-audio.cjs');const {createMeetingDetector}=require('./meeting-detect.cjs');const {buildBarMenu,cleanMicrophones}=require('./bar-menu.cjs');
const {createSettingsStore}=require('./settings-store.cjs');
const {createProviderVault,describeProviderFailure}=require('./provider-vault.cjs');
const {createGpuPack}=require('./gpu-pack.cjs');
const {createFlowFeatures}=require('./flow-features.cjs');
const {createScratchpadStore}=require('./scratchpad-store.cjs');
const {createRewriteService}=require('./rewrite-service.cjs');
const {createBrowserBridge,createPairingStore,resolveProvider}=require('./browser-bridge.cjs');
const {createActionRunner,createCustomActions,MAX_CUSTOM}=require('./text-actions.cjs');
const {createAudioSaver}=require('./audio-export.cjs');
const {createQuickMenu,createQuickMenuPreferences,SHORTCUTS:QUICK_SHORTCUTS,SPEAK_ITEMS:QUICK_SPEAK_ITEMS}=require('./quick-menu.cjs');
const {createSpeechService,createSpeechPreferences,parseSpeechCommand,scriptInstruction,VOICES:SPEECH_VOICES,INDIC_VOICES,PODCAST_LANGUAGES}=require('./speech-service.cjs');
const {createSpeechEngine}=require('./speech-engine.cjs');
const {createSpeaker}=require('./speaker.cjs');
let speech=null,speechEngine=null,speechSpeaker=null,speechPrefs=null,speechAutoPaused=false,speechBarTitle='',commandTalk=null,replySpeaking=false,registeredDirectKeys=[],directBusy=false;
let actionRunner=null,customActions=null,quickMenu=null,quickMenuPrefs=null,registeredQuickMenuKey=null,quickMenuFailed=false,audioFolder='';
// Saves the latest read-aloud or podcast audio as an MP3 and offers to show it.
async function saveSpeechAudio(){const saved=await speech.save();recordDiagnostic('speech.save','info',{complete:saved.complete});showOnBar({title:saved.complete?'Audio saved':'Audio saved (stopped early)',body:saved.name,accept:'Show file',onClick:()=>{try{shell.showItemInFolder(saved.file)}catch{}},timeoutMs:12000});return saved}
// The quick menu shortcut: pops the actions menu up on text selected in any app.
const {createCommandConversation,DIRECT_ACTIONS}=require('./command-conversation.cjs');
async function captureMenuSelection(){const appInfo=await focusedDestination();if(!appInfo?.inspected||appInfo.field==='sensitive'||isSelectionCopyUnsafe(appInfo.process))return'';return textInserter.captureSelection({lineCopyEditor:copiesLineWithoutSelection(appInfo.process)})}
// Direct shortcuts: Ctrl+Alt+1 to 9 run a text action on the selection straight away, without opening the quick menu.
const DIRECT_KEYS=DIRECT_ACTIONS.map((id,index)=>({id,key:'Control+Alt+'+(index+1),label:(process.platform==='darwin'?'Control+Option+':'Ctrl+Alt+')+(index+1)}));
async function runDirectAction(id){if(directBusy||!commandTalk)return;directBusy=true;try{await new Promise(resolve=>setTimeout(resolve,350));/* let the shortcut's own keys come up before copying the selection */const target=await focusedDestination();let selected='';try{selected=String(await captureMenuSelection()||'')}catch{selected=''}recordDiagnostic('quickmenu.direct','info',{action:id,hasSelection:Boolean(selected.trim())});await commandTalk.runMenu(id,selected,{target})}catch{}finally{directBusy=false}}
function configureDirectShortcuts(enabled){try{for(const key of registeredDirectKeys){try{globalShortcut.unregister(key)}catch{}}registeredDirectKeys=[];if(!enabled||!commandTalk)return;for(const item of DIRECT_KEYS){try{if(globalShortcut.register(item.key,()=>{void runDirectAction(item.id)}))registeredDirectKeys.push(item.key)}catch{}}recordDiagnostic('quickmenu.direct-shortcuts','info',{registered:registeredDirectKeys.length})}catch{}}
function configureQuickMenuShortcut(enabled,key){try{if(registeredQuickMenuKey){globalShortcut.unregister(registeredQuickMenuKey);registeredQuickMenuKey=null}quickMenuFailed=false;if(!enabled||!key||!quickMenu)return;const open=()=>{void quickMenu.open().catch(()=>{})};const attempt=candidate=>{try{return globalShortcut.register(candidate,open)}catch{return false}};let used=attempt(key)?key:null;/* Another app may own the shortcut: take the next free one and remember it. */if(!used){used=QUICK_SHORTCUTS.find(candidate=>candidate!==key&&attempt(candidate))||null;if(used)void quickMenuPrefs.update({shortcut:used}).catch(()=>{})}if(used)registeredQuickMenuKey=used;else quickMenuFailed=true;recordDiagnostic('quickmenu.shortcut',used?'info':'warn',{registered:Boolean(used),moved:Boolean(used&&used!==key)})}catch{quickMenuFailed=true}}
const quickMenuInfo=async()=>{const saved=await quickMenuPrefs.get();return{...saved,shortcut:saved.enabled&&registeredQuickMenuKey?registeredQuickMenuKey:saved.shortcut,shortcuts:QUICK_SHORTCUTS,registered:Boolean(registeredQuickMenuKey),failed:quickMenuFailed,directKeys:DIRECT_KEYS.map(item=>({id:item.id,label:item.label,registered:registeredDirectKeys.includes(item.key)}))}};
const speechInfo=async()=>({...speechEngine.status(),preferences:await speechPrefs.get(),voices:SPEECH_VOICES,indicVoices:INDIC_VOICES,podcastLanguages:PODCAST_LANGUAGES,canSave:speech.canSave(),audioFolder,playback:speech.status(),answer:commandTalk?.latest()||"",outputs:commandTalk?.outputs()||[],state:speech.status().status});
const followUp=require('./follow-up.cjs').createFollowUp(()=>sendRecordingCommand('follow-up'));
let allowFollowUp=false;
function stopSpeech(){
  followUp.cancel();speechAutoPaused=false;
  return speech?.stop();
}
function onSpeechState(state){
  if(state.status==='preparing')followUp.cancel();
  if(state.status==='idle'){
    followUp.ended(state.reason);
    replySpeaking=false;ringAlert.speechEnded();
    const prompt=recordingIndicator?.getPrompt();
    if(prompt?.title==='Downloading the voice'||prompt?.title===speechBarTitle||prompt?.accept==='Stop')recordingIndicator.dismissPrompt();
    speechBarTitle='';
    if(state.error)showOnBar({title:'Reading interrupted',body:state.error,accept:'Retry',onClick:()=>void speech.seek('retry').catch(()=>{}),timeoutMs:30000});
    return;
  }
  replySpeaking=state.kind==='reply';
  if(state.status==='playing'&&replySpeaking){if(recordingIndicator?.getPrompt()?.accept==='Insert'||ringAlert.speaking()||(ringAlert.active()&&recordingIndicator?.getPrompt()?.accept==='Dismiss'))return;showOnBar({title:'Syllorbit',body:state.current,accept:'Stop',onClick:stopSpeech,timeoutMs:0});return;}
  if(state.status==='playing'&&!replySpeaking&&!speechBarTitle){
    speechBarTitle=state.kind==='read'?'Reading aloud':state.kind==='explain'?'Explaining aloud':'Playing podcast';
    showOnBar({title:speechBarTitle,body:state.warning||'Use Read Aloud settings to pause, skip or change speed.',accept:'Stop',onClick:stopSpeech,timeoutMs:0});
  }
}
async function playbackControl(action){
  followUp.cancel();speechAutoPaused=false;
  if(action==='stop')return stopSpeech();
  if(action==='pause')return speech.pause()||speech.status().status==='paused';
  if(action==='resume')return speech.resume()||(speech.status().total? (await speech.seek('retry')).ok:false);
  if(['slower','faster'].includes(action)){
    const prefs=await speechPrefs.get();
    const next=await speechPrefs.update({speed:prefs.speed+(action==='slower'?-0.1:0.1)});
    await speech.seek('speed',next.speed);return true;
  }
  if(!['previous','next','restart','retry'].includes(action))throw new Error('Invalid playback control');
  return (await speech.seek(action)).ok;
}
async function runSpeechCommand(command,selected){
  speechAutoPaused=false;
  const done=(ok,message)=>{
    if(!ok)showOnBar({title:'Read aloud',body:message,timeoutMs:8000});
    return {handled:true,ok,type:'speech',message};
  };
  try{
    if(command.type==='save') return done(true,'Saved '+(await saveSpeechAudio()).name);
    if(!['read','explain','podcast-short','podcast-full'].includes(command.type)){
      const interrupted=speech.status().status==='paused'&&['previous','next','restart','slower','faster'].includes(command.type);
      const ok=await playbackControl(command.type);
      if(ok&&interrupted)speech.resume();
      return done(ok,ok?'Playback updated.':'Nothing to '+command.type+'.');
    }
    if(!selected.trim())return done(false,'Select some text first, then ask again.');
    if(!speechEngine.status().downloaded)showOnBar({title:'Downloading the voice',body:'Reading will start when the download finishes.',accept:'Cancel',onClick:stopSpeech,timeoutMs:0});
    const result=await speech.speak({kind:command.type,text:selected,language:command.language,readingMode:command.readingMode});
    return done(result.ok,result.ok?(command.type==='read'?'Reading aloud':command.type==='explain'?'Explaining aloud':'Playing podcast'):'Reading cancelled.');
  }catch(error){return done(false,String(error?.message||'Playback failed.').slice(0,200));}
}
const {sameDestination}=require('./text-inserter.cjs');
async function focusedDestination(){
  const appInfo=await getForegroundApp();
  if(!appInfo)return null;
  const result={...appInfo,field:'unknown',selection:'unknown',inspected:false,
    category:classifyApplication(appInfo.process,appInfo.title)};
  try{
    const field=JSON.parse(await runHelper(['--field'],2000));
    if(!field.windowId||field.windowId!==appInfo.windowId)return null;
    Object.assign(result,field);
  }catch{/* An unavailable accessibility provider cannot authorize insertion. */}
  return result;
}

async function insertAtTarget(value,target,expectedSelection=''){
  // The quick-menu Insert button may deliberately target a newly focused field.
  const expected=target===undefined?await focusedDestination():target;
  return textInserter.insert(value,async capture=>{
    const check=async()=>{
      const current=await focusedDestination();
      if(!sameDestination(expected,current)||!current.fieldId||current.field!=='editable'||!current.inspected)
        throw new Error('The writing field changed or could not be verified.');
      return current;
    };
    const current=await check();
    if(expectedSelection){
      const selected=await capture({lineCopyEditor:copiesLineWithoutSelection(current.process)});
      if(selected!==expectedSelection)throw new Error('The highlighted text changed.');
      await check();
    }else if(expectedSelection===''&&current.selection!=='empty'){
      throw new Error('Cannot confirm an empty selection. Your draft is ready to copy.');
    }
  });
}
// Dictation goes back to the field where it started, or stays a draft.
const writingDestination=createLook({
  ownWindow:()=>{const own=BrowserWindow.getFocusedWindow();return own&&!own.isDestroyed()&&!recordingIndicator.acceptsSender(own.webContents)?own:null},
  frontProcess:async()=>(await frontWindow())?.process.toLocaleLowerCase(),ownProcess:ownProcessName(),elsewhere:focusedDestination
});
const writingTarget=createWritingTarget({
  look:writingDestination,insert:(text,check)=>textInserter.insert(text,check),
  onDraft:draft=>{
    recordDiagnostic('dictation.draft-kept','info',{reason:draft.reason});
    if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('dictation:draft',{waiting:true});
    const copy=()=>{const saved=writingTarget.draft();if(saved)require('electron').clipboard.writeText(saved.text)};
    const paste=()=>{void writingTarget.pasteDraft().then(result=>{if(result.inserted)announceDraft()}).catch(()=>undefined)};
    showOnBar({title:draft.title,body:draft.body,timeoutMs:60000,...(draft.reason==='elevated'?{accept:'Copy',onClick:copy}:{accept:'Paste here',onClick:paste,other:'Copy',onOther:copy}),
      // Closing the card with the X throws the draft away; a card that merely timed out keeps it on Home.
      onDismiss:reason=>{if(reason==='dismissed'){writingTarget.clearDraft();announceDraft()}}});
  }
});
function announceDraft(){if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('dictation:draft',{waiting:Boolean(writingTarget.draft())})}
let browserBridge=null,browserPairing=null;
const browserExtensionFolder=()=>app.isPackaged?path.join(process.resourcesPath,'browser-extension'):path.join(__dirname,'..','browser-extension');
const browserBridgeInfo=async()=>({code:await browserPairing.get(),folder:browserExtensionFolder(),...browserBridge.status()});
const {createPcActions}=require('./pc-actions.cjs');
const {createModelDownloader}=require('./model-downloader.cjs');
const {createTextInserter}=require('./text-inserter.cjs');
const {createLocalGuard}=require('./local-only.cjs');
const passageIndex=require('./passage-index.cjs').createPassageIndex();
const {createDiagnosticsLog}=require('./diagnostics-log.cjs');
const {resolveTranscriptionRuntime}=require('./transcription-runtime.cjs');
const {createTranscriptionWorker}=require('./transcription-worker.cjs');
const {replaceSpokenEmojiCommands}=require('./spoken-emoji.cjs');
const {isTrustedAppNavigation,shouldGrantMediaPermission}=require('./security-policy.cjs');
const {resolveRecordingPath}=require('./recording-path.cjs');
const {configureWindowsLogin,isHiddenStartup,shouldShowOnSecondInstance}=require('./windows-startup.cjs');
const {createDictationPipeline}=require('./dictation-pipeline.cjs');const{sanitizeTimeline}=require('./speech-layout.cjs');
const {LOCAL_MODELS}=require('./local-models.cjs');
const {createCloudTranscriber}=require('./cloud-transcription.cjs');
const {isSelectionCopyUnsafe,copiesLineWithoutSelection,classifyApplication,normaliseAppStyles}=require('./app-context.cjs');
const {BRAND}=require('./brand.cjs');
const {migrateUserData,hasAppData}=require('./data-migration.cjs');
const {createOnboardingState}=require('./onboarding-state.cjs');
const {createDataTransfer,IMPORT_SOURCES}=require('./data-transfer.cjs');
const {recommendModel}=require('./system-profile.cjs');
const {applyRetention}=require('./retention.cjs');
// Syllorbit keeps its data in its own folder. Data from Harvionyx Flow is copied
// across once, before anything else reads the profile; the earlier folder is
// left untouched. If the copy cannot be verified the app keeps working from
// the earlier folder and tries again on the next launch.
app.setName(BRAND.productName);
let migrationResult={status:'fresh'};
if(process.env.HARVIONYX_TEST_USER_DATA){
  const testTarget=path.resolve(process.env.HARVIONYX_TEST_USER_DATA);
  if(process.env.SYLLORBIT_TEST_LEGACY_DATA){try{migrationResult=migrateUserData({appDataDir:path.dirname(testTarget),targetDir:testTarget,legacyDirs:[path.resolve(process.env.SYLLORBIT_TEST_LEGACY_DATA)]})}catch(error){migrationResult={status:'failed',error:String(error.message||error).slice(0,300)}}}
  app.setPath('userData',testTarget);
}else{
  const appDataDir=app.getPath('appData'),targetDir=path.join(appDataDir,BRAND.dataFolder);
  try{migrationResult=migrateUserData({appDataDir,targetDir})}catch(error){migrationResult={status:'failed',source:'',error:String(error.message||error).slice(0,300)}}
  app.setPath('userData',migrationResult.status==='failed'&&migrationResult.source?migrationResult.source:targetDir);
}
let onboardingState=null,dataTransfer=null;const freshRecordings=new Set();
const diagnostics=createDiagnosticsLog({filePath:path.join(app.getPath('userData'),'diagnostics','events.jsonl'),fs});
const transcriptionRuntime=resolveTranscriptionRuntime({packaged:app.isPackaged,resourcesPath:process.resourcesPath,projectRoot:path.resolve(__dirname,'..'),python:process.env.HARVIONYX_PYTHON||(process.platform==='win32'?'python':'python3')});
function recordDiagnostic(event,level='info',details={}){void diagnostics.record(event,level,details).catch(()=>{})}
recordDiagnostic('app.main-entered','info',{version:process.versions.electron,platform:process.platform,architecture:process.arch});
recordDiagnostic('data.migration',migrationResult.status==='failed'?'error':'info',{status:migrationResult.status,files:migrationResult.files||0,linked:migrationResult.linkedFiles||0,code:migrationResult.error?String(migrationResult.error).replace(/[^A-Za-z0-9 ._()-]/g,'').slice(0,120):''});
function testMark(stage){if(process.env.HARVIONYX_TEST_USER_DATA){try{require('node:fs').appendFileSync(path.join(process.env.HARVIONYX_TEST_USER_DATA,'launch.log'),`${new Date().toISOString()} ${stage}\n`)}catch{}}}
testMark('main-entered');
let mainWindow=null;
let tray=null;
let appSettings=null;
let isQuitting=false;
let launchHidden=false;
const hasSingleInstanceLock=app.requestSingleInstanceLock();
app.on('second-instance',(_event,argv)=>{if(shouldShowOnSecondInstance(argv))showMainWindow()});
let shortcutPaused=false;
let meetingShortcutPaused=false;
function trayIconPath(){if(process.platform==='darwin')return app.isPackaged?path.join(process.resourcesPath,'tray-icon.png'):path.join(__dirname,'../build/icon.png');return app.isPackaged?path.join(process.resourcesPath,'app-icon.ico'):path.join(__dirname,'../build/icon.ico')}
function showMainWindow(){if(!mainWindow||mainWindow.isDestroyed())return createWindow({show:true});if(mainWindow.isMinimized())mainWindow.restore();mainWindow.show();mainWindow.focus();}
function sendRecordingCommand(action){if(mainWindow&&!mainWindow.isDestroyed()&&!mainWindow.webContents.isLoadingMainFrame())mainWindow.webContents.send('recording:command',action)}
function refreshTrayMenu(){if(!tray)return;tray.setContextMenu(Menu.buildFromTemplate([{label:'Open Syllorbit',click:showMainWindow},{type:'separator'},{label:'Start dictation',click:()=>sendRecordingCommand('start')},...(recordingIndicator.isHiddenAtRest()?[{label:'Show floating bar',click:()=>{recordingIndicator.showAtRest();refreshTrayMenu()}}]:[]),{label:shortcutPaused?'Resume dictation shortcut':'Pause dictation shortcut',click:()=>{try{if(shortcutPaused){shortcutController.start(appSettings.shortcut,appSettings.shortcutMode);shortcutPaused=false;recordDiagnostic('shortcut.resumed','info',{result:'success'})}else{shortcutController.stop();shortcutPaused=true;recordDiagnostic('shortcut.paused','info',{result:'success'})}}catch(error){recordDiagnostic('shortcut.resume-failed','error',{code:'tray-shortcut-resume-failed'});tray?.displayBalloon?.({title:'Syllorbit',content:'The dictation shortcut could not be resumed. Open the app to review Diagnostics.'})}refreshTrayMenu()}},{type:'separator'},{label:'Quit Syllorbit',click:()=>{isQuitting=true;app.quit()}}]));}
function createTray(){const mac=process.platform==='darwin';if(tray||(process.platform!=='win32'&&!mac))return;let icon=nativeImage.createFromPath(trayIconPath());if(icon.isEmpty())icon=nativeImage.createEmpty();else if(mac)icon=icon.resize({width:18,height:18});tray=new Tray(icon);tray.setToolTip('Syllorbit · local voice dictation');/* On the Mac a click opens the menu bar menu itself. */if(!mac){tray.on('click',showMainWindow);tray.on('double-click',showMainWindow)}refreshTrayMenu()}
async function createWindow({show=true}={}){if(mainWindow&&!mainWindow.isDestroyed()){if(show)showMainWindow();return mainWindow}const iconPath=trayIconPath();const entryPath=path.resolve(__dirname,'../dist/index.html');const devServerUrl=process.env.VITE_DEV_SERVER_URL;const win=new BrowserWindow({title:'Syllorbit',icon:iconPath,width:1100,height:760,minWidth:760,minHeight:600,show,backgroundColor:'#101218',webPreferences:{preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true}});mainWindow=win;win.webContents.setWindowOpenHandler(()=>({action:'deny'}));const guardNavigation=(event,url)=>{if(!isTrustedAppNavigation(url,{appEntryPath:entryPath,devServerUrl}))event.preventDefault()};win.webContents.on('will-navigate',guardNavigation);win.webContents.on('will-redirect',guardNavigation);win.webContents.on('render-process-gone',()=>{meetingCaptureAllowed=false;shortcutController.setOutputMuted(false);recordingIndicator.setMode('resting');if(meetingShortcutPaused){meetingShortcutPaused=false;if(!shortcutPaused&&appSettings){try{shortcutController.start(appSettings.shortcut,appSettings.shortcutMode)}catch{recordDiagnostic('shortcut.resume-after-render-crash-failed','error',{code:'shortcut-resume-failed'})}}}recordDiagnostic('meeting.capture.renderer-ended','error',{code:'renderer-process-gone'})});testMark('browser-window-created');recordDiagnostic('app.window-created','info',{electronSandbox:true,brandedWindowIcon:true,initiallyHidden:!show});win.on('ready-to-show',()=>{if(show&&!launchHidden)win.show()});win.on('close',event=>{if(!isQuitting&&appSettings?.closeToTray&&tray){event.preventDefault();win.hide();recordDiagnostic('app.window-hidden-to-tray','info',{result:'hidden'})}});win.on('closed',()=>{if(mainWindow===win){mainWindow=null;if(!appSettings?.closeToTray){speech?.stop();speechSpeaker?.close()}}testMark('browser-window-closed')});const loaded=devServerUrl?win.loadURL(devServerUrl):win.loadFile(entryPath);await loaded;return win}
function installApplicationMenu(){const navigate=page=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('app:navigate',page)};Menu.setApplicationMenu(Menu.buildFromTemplate([{label:'Syllorbit',submenu:[{label:'About Syllorbit',click:()=>void dialog.showMessageBox(mainWindow||undefined,{title:'About Syllorbit',message:'Syllorbit',detail:`by Harvionyx
Version ${app.getVersion()}

Your voice, in motion.

Free voice dictation that runs on this computer. Local speech recognition works offline once a model is downloaded.

harvionyx.com`})},{type:'separator'},{role:'quit'}]},{label:'Edit',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},{label:'Help',submenu:[{label:'Getting started',click:()=>navigate('help')},{label:'Diagnostics',click:()=>navigate('diagnostics')}]}]));}
const IS_MAC=process.platform==='darwin';const {createMacActions,macProcessName}=require('./mac-support.cjs');const hookPath=IS_MAC?(app.isPackaged?path.join(process.resourcesPath,'HarvionyxKeyHelper'):path.join(__dirname,'../native/mac/HarvionyxKeyHelper')):(app.isPackaged?path.join(process.resourcesPath,'HarvionyxKeyboardHook.exe'):path.join(__dirname,'../native/HarvionyxKeyboardHook.exe'));
function sendPasteInput(){return new Promise((resolve,reject)=>{const child=spawn(hookPath,['--paste'],{windowsHide:true,stdio:'ignore'});child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error(IS_MAC&&code===4?'Allow Syllorbit in System Settings > Privacy & Security > Accessibility so it can type for you':`The paste shortcut could not be sent (exit ${code})`)))})}
function runHelper(args,timeoutMs=4000){return new Promise((resolve,reject)=>{let out='';const child=spawn(hookPath,args,{windowsHide:true,stdio:['ignore','pipe','ignore']});const timer=setTimeout(()=>{child.kill();reject(new Error('Keyboard helper timed out'))},timeoutMs);child.stdout.on('data',d=>{if(out.length<8192)out+=d});child.once('error',error=>{clearTimeout(timer);reject(error)});child.once('close',code=>{clearTimeout(timer);code===0?resolve(out):reject(new Error(`Keyboard helper exited ${code}`))})})}
function ownProcessName(){return path.basename(process.execPath,path.extname(process.execPath)).toLocaleLowerCase()}
async function frontWindow(){if(!fsSync.existsSync(hookPath))return null;try{const parsed=JSON.parse((await runHelper(['--foreground'],2000)).trim());return parsed&&typeof parsed.process==='string'?parsed:null}catch{return null}}
async function getForegroundApp(){try{const parsed=await frontWindow();if(!parsed||parsed.process.toLocaleLowerCase()===ownProcessName())return null;return{windowId:parsed.windowId,process:(IS_MAC?macProcessName(parsed.process):parsed.process).slice(0,80),title:typeof parsed.title==='string'?parsed.title.slice(0,200):''}}catch{return null}}
const textInserter=createTextInserter({clipboard:require('electron').clipboard,sendPaste:sendPasteInput,sendCopy:()=>runHelper(['--copy'],3000)});
const emitShortcutEvent=event=>{if((event.type==='down'||event.type==='toggle')&&!['recording','processing'].includes(recordingIndicator.getMode()))void writingTarget.begin();if(event.type==='error')recordDiagnostic('shortcut.failed','error',{code:'shortcut-runtime-failure'});else if(event.type==='down'||event.type==='up')recordDiagnostic('shortcut.event','info',{reason:event.reason||event.type});for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send('shortcut:event',event)};
const shortcutController=createShortcutController({globalShortcut,spawn,helperPath:hookPath,emit:emitShortcutEvent});
let settingsStore=null;
// Set when the settings file was damaged or could not be opened at the start.
let settingsProblem=null;
const overlayPath=resolveRecordingIndicatorPath(__dirname);
const recordingIndicator=createRecordingIndicator({BrowserWindow,screen,isQuitting:()=>isQuitting,filePath:overlayPath,preloadPath:path.join(__dirname,'indicator-preload.cjs'),setIntervalFn:setInterval,clearIntervalFn:clearInterval,settings:{get:()=>settingsStore?settingsStore.get():Promise.resolve(null),update:patch=>settingsStore?settingsStore.update(patch):Promise.resolve(null)},onAction:action=>{if(action==='menu'){void openBarMenu().catch(()=>undefined);return}if(action==='text-menu'){openTextMenuFromBar();return}if(action==='language'){void flowFeatures?.cycleLanguage().catch(()=>undefined);return}if(action==='notes'){void openNotesPanel().catch(error=>recordDiagnostic('meeting.notes-panel-failed','error',{code:String(error?.message||'error').slice(0,120)}));return}sendRecordingCommand(action==='ask-ai'?'command':action)}});
// Notes side panel: the main window docks to the right edge of the display the
// pointer is on, switches to a compact notes layout, and starts a meeting note.
let savedMainBounds=null;
async function openNotesPanel(){const win=await createWindow({show:false});const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;if(win.isMaximized())win.unmaximize();if(!savedMainBounds)savedMainBounds=win.getBounds();const width=Math.min(460,area.width);win.setMinimumSize(380,520);win.setBounds({x:area.x+area.width-width-12,y:area.y+12,width,height:Math.max(520,area.height-24)});win.setAlwaysOnTop(true,'floating');showMainWindow();
  // Runs with a user gesture so the page may request PC-audio capture, and
  // waits until the notes page is mounted on a freshly created window.
  await win.webContents.executeJavaScript("new Promise(resolve=>{const started=Date.now();const go=()=>{if(document.documentElement.dataset.quickNoteReady==='true'){window.dispatchEvent(new CustomEvent('harvionyx:quick-note',{detail:{layout:'side'}}));resolve(true)}else if(Date.now()-started>8000)resolve(false);else setTimeout(go,50)};go()})",true);recordDiagnostic('meeting.notes-panel-opened','info',{result:'side-panel'})}
ipcMain.handle('window:layout',async(event,mode)=>{if(!mainWindow||mainWindow.isDestroyed()||event.sender!==mainWindow.webContents||(mode!=='side'&&mode!=='normal'))throw new Error('Invalid window layout');if(mode==='normal'){mainWindow.setAlwaysOnTop(false);mainWindow.setMinimumSize(760,600);if(savedMainBounds){mainWindow.setBounds(savedMainBounds);savedMainBounds=null}}return{mode}});
const ALLOWED_LANGUAGES=new Set(require('./languages.cjs').LANGUAGE_CODES);
let activeShortcut='CapsLock';
let historyStore=null;
let meetingNotesStore=null;
let scratchpadStore=null;
let flowFeatures=null;
let providerVault=null;
let meetingNotesAI=null;
let meetingCaptureAllowed=false;
let indicatorMuteOverride=null;
ipcMain.handle('recording:save',async(_e,{bytes,mimeType,live,keep})=>{if(!Buffer.isBuffer(bytes)&&!(bytes instanceof Uint8Array))throw new Error('Invalid recording payload');const data=Buffer.from(bytes);if(!data.length)throw new Error('Recording is empty');let ext;if(mimeType?.includes('webm')&&data.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))ext='webm';else if(mimeType?.includes('ogg')&&data.subarray(0,4).toString()==='OggS')ext='ogg';else throw new Error('Recording format validation failed');const dir=path.join(app.getPath('userData'),'recordings');await fs.mkdir(dir,{recursive:true});const name=`${live===true?'live':'recording'}-${new Date().toISOString().replace(/[:.]/g,'-')}.${ext}`,filePath=path.join(dir,name);await fs.writeFile(filePath,data,{flag:'wx'});/* Audio saved on purpose is not cleaned up after a transcription. */if(keep!==true)freshRecordings.add(filePath);if(freshRecordings.size>200)freshRecordings.delete(freshRecordings.values().next().value);return{saved:true,path:filePath,bytes:data.length};});
ipcMain.handle('recording:import',async(_event,{fileName,bytes})=>{if(typeof fileName!=='string'||(!Buffer.isBuffer(bytes)&&!(bytes instanceof Uint8Array)))throw new Error('Invalid audio import');return saveImportedRecording({recordingsDir:path.join(app.getPath('userData'),'recordings'),fileName,bytes,io:fs})});
ipcMain.handle('microphone:permission',async()=>{const status=readMicrophonePermissionStatus(systemPreferences);recordDiagnostic('microphone.permission','info',{permission:status});return{status}});
ipcMain.handle('settings:get',async()=>settingsStore.get());
ipcMain.handle('settings:update',async(_event,patch)=>{const current=await settingsStore.get();let next=await settingsStore.update(patch);settingsProblem=null;if(next.shortcut!==current.shortcut||next.shortcutMode!==current.shortcutMode){if(meetingShortcutPaused){activeShortcut=next.shortcut}else try{shortcutController.start(next.shortcut,next.shortcutMode);shortcutPaused=false;activeShortcut=next.shortcut;recordDiagnostic('shortcut.registered','info',{shortcut:next.shortcut,mode:next.shortcutMode,result:'success',helperAvailable:fsSync.existsSync(hookPath)})}catch(error){recordDiagnostic('shortcut.registration-failed','error',{code:'shortcut-conflict-or-unsupported',shortcut:next.shortcut,mode:next.shortcutMode});await settingsStore.update({shortcut:current.shortcut,shortcutMode:current.shortcutMode});try{shortcutController.start(current.shortcut,current.shortcutMode);activeShortcut=current.shortcut}catch(restoreError){emitShortcutEvent({type:'error',message:`Previous shortcut could not be restored: ${restoreError.message}`})}throw error}}if(next.launchAtLogin!==current.launchAtLogin){try{const configured=configureWindowsLogin({app,settings:next});if(!configured)throw new Error('Windows sign-in startup is only available on Windows')}catch(error){await settingsStore.update({launchAtLogin:current.launchAtLogin});next={...next,launchAtLogin:current.launchAtLogin};recordDiagnostic('startup.configuration-failed','error',{code:'login-item-configuration-failed'});throw error}}if(next.gpuAcceleration!==current.gpuAcceleration){try{await refreshWorkerEnv();if(!jobs.size)transcriptionWorker.stop()}catch{}}appSettings=next;configurePasteLastShortcut(next.pasteLastShortcutEnabled);configureAICommandShortcut(next.aiCommandShortcutEnabled,next.aiCommandShortcutKey);recordingIndicator.setAICommandEnabled(next.aiCommandShortcutEnabled);recordingIndicator.setTheme('dark');flowFeatures?.configure(next);setupMeetingDetector().setEnabled(next.meetingDetection!==false);if(recordingIndicator.getMode()==='recording')shortcutController.setOutputMuted(indicatorMuteOverride??next.muteSystemAudioWhileRecording);refreshTrayMenu();recordDiagnostic('settings.updated','info',{launchAtLogin:next.launchAtLogin,closeToTray:next.closeToTray,muteSystemAudioWhileRecording:next.muteSystemAudioWhileRecording});return next});
ipcMain.handle('shortcut:get',async()=>({shortcut:activeShortcut}));
ipcMain.handle('shortcut:set',async(_event,{shortcut,mode='toggle'})=>{if(typeof shortcut!=='string'||shortcut.length>80||!/^[A-Za-z0-9+]+$/.test(shortcut)||!['hold','toggle'].includes(mode)||(shortcut==='CapsLock'&&mode==='toggle'))throw new Error('Unsupported shortcut');const current=await settingsStore.get(),next=await settingsStore.update({shortcut,shortcutMode:mode,dictationShortcutKey:shortcut});try{shortcutController.start(next.shortcut,next.shortcutMode);activeShortcut=next.shortcut;return{shortcut:activeShortcut,mode:next.shortcutMode}}catch(error){await settingsStore.update({shortcut:current.shortcut,shortcutMode:current.shortcutMode});try{shortcutController.start(current.shortcut,current.shortcutMode);activeShortcut=current.shortcut}catch(restoreError){emitShortcutEvent({type:'error',message:`Previous shortcut could not be restored: ${restoreError.message}`})}throw error}});
ipcMain.handle('recording:indicator-variant',async(event,variant)=>{if(!mainWindow||event.sender!==mainWindow.webContents)throw new Error('Invalid recording indicator sender');if(variant!=='dictation'&&variant!=='command')throw new Error('Invalid recording indicator variant');return{variant:recordingIndicator.setVariant(variant)}});
ipcMain.handle('recording:indicator-state',async(event,input)=>{if(!mainWindow||event.sender!==mainWindow.webContents)throw new Error('Invalid recording indicator sender');const state=typeof input==='string'?input:input?.state;const requestedMute=typeof input==='object'&&input!==null?input.muteSystemAudio:undefined;if(!['hidden','resting','recording','processing'].includes(state)||(requestedMute!==undefined&&typeof requestedMute!=='boolean'))throw new Error('Invalid recording indicator state');indicatorMuteOverride=requestedMute??null;const nextState=recordingIndicator.setMode(state);if(nextState==='recording'){ringAlert.quiet();if(recordingIndicator.getVariant()!=='command')void writingTarget.begin({keepRecent:true})}if(speech){if(nextState==='recording'){followUp.cancel();if(speech.pause())speechAutoPaused=true}else if(nextState!=='processing'&&speechAutoPaused){speechAutoPaused=false;speech.resume()}}const mute=nextState==='recording'&&(indicatorMuteOverride??appSettings.muteSystemAudioWhileRecording);const available=shortcutController.setOutputMuted(mute);if(mute&&!available)recordDiagnostic('audio.output-mute-unavailable','warn',{code:'native-audio-control-unavailable'});if(nextState!=='recording')indicatorMuteOverride=null;flowFeatures?.onIndicatorState(nextState,recordingIndicator.getVariant());return{state:nextState}});
ipcMain.handle('recording:indicator-elapsed',async(_event,seconds)=>{if(!Number.isInteger(seconds)||seconds<0||seconds>86400)throw new Error('Invalid recording duration');recordingIndicator.setElapsed(seconds);return{seconds}});
ipcMain.handle('recording:indicator-level',async(event,level)=>{if(!mainWindow||event.sender!==mainWindow.webContents||typeof level!=='number'||!Number.isFinite(level)||level<0||level>1)throw new Error('Invalid recording level');recordingIndicator.setLevel(level);return{level}});
ipcMain.on('recording:indicator-action',(event,action)=>recordingIndicator.handleAction(event.sender,action));
ipcMain.handle('meeting:display-capture-enable',async(event,enabled)=>{if(!mainWindow||event.sender!==mainWindow.webContents||typeof enabled!=='boolean')throw new Error('Invalid meeting capture request');meetingCaptureAllowed=enabled;return{enabled:meetingCaptureAllowed}});
ipcMain.handle('meeting:shortcut-pause',async(event,paused)=>{if(!mainWindow||event.sender!==mainWindow.webContents||typeof paused!=='boolean')throw new Error('Invalid meeting shortcut state');if(paused===meetingShortcutPaused)return{paused};meetingShortcutPaused=paused;if(paused){shortcutController.stop();recordDiagnostic('shortcut.paused-for-meeting','info',{result:'success'})}else if(!shortcutPaused){const current=await settingsStore.get();shortcutController.start(current.shortcut,current.shortcutMode);activeShortcut=current.shortcut;recordDiagnostic('shortcut.resumed-after-meeting','info',{result:'success'})}return{paused:meetingShortcutPaused}});
// --- Meeting notes: action items, follow-up, translation, cross-meeting Q&A,
// file import, audio deletion, mark-a-moment and meeting detection.
const ownWindow=event=>Boolean(mainWindow&&!mainWindow.isDestroyed()&&event.sender===mainWindow.webContents);
let meetingService=null;
let meetingJournal=null;
function sendMeetingEvent(change){const event=change.note?{...change,note:viewNote(change.note)}:change;if(mainWindow&&!mainWindow.isDestroyed()&&!mainWindow.webContents.isLoadingMainFrame())mainWindow.webContents.send('meeting-notes:event',event)}
function setupMeetings(){
  const recordingsDir=path.join(app.getPath('userData'),'recordings');
  meetingJournal=createMeetingJournal({root:path.join(app.getPath('userData'),'meeting-journal'),recordingsDir,io:fs});
  meetingService=createMeetingService({
    store:meetingNotesStore,journal:meetingJournal,ai:meetingNotesAI,index:passageIndex,settings:settingsStore,recordingsDir,io:fs,emit:sendMeetingEvent,diagnostic:recordDiagnostic,
    transcribe:async({jobId,recordingPath,language,durationSeconds,onProgress})=>{
      const prefs=await speechSettings.get();
      const target=await resolveRecordingPath(recordingsDir,recordingPath,fs);
      const info=await fs.stat(target);
      if(!info.isFile()||!info.size)throw new Error('Recording is missing or empty');
      const result=await dictationPipeline.process({id:jobId,model:LOCAL_MODELS.has(prefs.localModel)?prefs.localModel:'',language,vocabulary:prefs.vocabulary,purpose:'meeting',durationSeconds,recordingPath:target,onProgress});
      for(const warning of result.warnings||[])recordDiagnostic('transcription.warning','warn',{code:warning.replace(/[^A-Za-z0-9+._ -]/g,'').slice(0,120)});
      recordDiagnostic('transcription.completed','info',{engine:result.engine,purpose:'meeting',durationMs:result.durationMs});
      return result;
    }
  });
  registerMeetingIpc({
    handle:(channel,handler)=>ipcMain.handle(channel,handler),handleTracked:trackOperation,trusted:event=>ownWindow(event)&&event.senderFrame===mainWindow.webContents.mainFrame,
    service:meetingService,store:meetingNotesStore,ai:meetingNotesAI,index:passageIndex,recordingsDir:()=>recordingsDir,documentsDir:()=>app.getPath('documents'),dialog,window:()=>mainWindow,io:fs,diagnostic:recordDiagnostic,languages:ALLOWED_LANGUAGES
  });
}
// Meetings must not offer to play sound that has been deleted.
async function forgetDeletedAudio(){
  const missing=new Set((await meetingService?.keepPaths()||[]).filter(file=>!fsSync.existsSync(file)));
  if(missing.size)await meetingNotesStore.forgetAudio(file=>missing.has(file)).catch(()=>recordDiagnostic('meeting.audio-links-failed','warn',{code:'store-update-failed'}));
}
let activeOperations=0;
function trackOperation(channel,handler){
 ipcMain.handle(channel,async(...args)=>{
  activeOperations++;
  try{return await handler(...args)}finally{activeOperations--}
 })
}
let meetingRecordingActive=false;
const MARK_SHORTCUT='Alt+Shift+M';
// A meeting that starts by itself is announced only once its sound is safely
// arriving. If that does not happen, the card says so instead.
let autoStarted=null;
function announceAutoStart(ok){
  if(!autoStarted)return;
  const {app:name,timer}=autoStarted;clearTimeout(timer);autoStarted=null;
  if(ok)showOnBar({title:`Taking notes · ${name}`,body:'Recording has started.',accept:'Stop and save',onClick:()=>sendMeetingCommand('stop'),timeoutMs:12000});
  else showOnBar({title:'Recording did not start',body:'Open Meetings to see why.',accept:'Open',onClick:()=>{void openNotesPanel({record:false}).catch(()=>undefined)},timeoutMs:15000});
}
ipcMain.handle('meeting:recording-state',async(event,active)=>{if(!ownWindow(event)||typeof active!=='boolean')throw new Error('Invalid meeting recording state');meetingRecordingActive=active;if(active)announceAutoStart(true);else if(autoStarted)announceAutoStart(false);try{if(active){if(!globalShortcut.isRegistered(MARK_SHORTCUT))globalShortcut.register(MARK_SHORTCUT,()=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('meeting:mark',{at:Date.now()})})}else if(globalShortcut.isRegistered(MARK_SHORTCUT))globalShortcut.unregister(MARK_SHORTCUT)}catch{recordDiagnostic('meeting.mark-shortcut-failed','warn',{code:'shortcut-conflict'})}return{active}});
// Messages appear as a card on the floating bar. The system notification is
// used only if the bar cannot show one.
function showOnBar({title,body,accept,onClick,other,onOther,onDismiss,timeoutMs}){try{recordingIndicator.showPrompt({title,body,accept,onAccept:onClick,other,onOther,onDismiss:onDismiss||(accept==='Stop'?()=>followUp.cancel():undefined)},{timeoutMs});return}catch{}try{const {Notification}=require('electron');if(!Notification.isSupported())return;const note=new Notification({title,body,silent:true,icon:trayIconPath()});if(onClick)note.on('click',onClick);note.show()}catch{}}
let meetingDetector=null;
// The floating bar's right-click menu. The window reports its microphones so
// the menu can list them; a choice is saved and sent back as a settings event.
let reportedMicrophones=[];
ipcMain.on('microphones:report',(event,list)=>{if(!mainWindow||event.sender!==mainWindow.webContents)return;reportedMicrophones=cleanMicrophones(list)});
function sendMeetingCommand(action){if(mainWindow&&!mainWindow.isDestroyed()&&!mainWindow.webContents.isLoadingMainFrame())mainWindow.webContents.send('meeting:command',action)}
async function saveFromBar(patch){const next=await settingsStore.update(patch);appSettings=next;if(mainWindow&&!mainWindow.isDestroyed()&&!mainWindow.webContents.isLoadingMainFrame())mainWindow.webContents.send('flow:event',{type:'settings',settings:next});return next}
function openTextMenuFromBar(){if(!quickMenu){showOnBar({title:'Still starting',body:'Try again in a moment.',timeoutMs:5000});return}void quickMenu.open({from:'bar'}).catch(()=>undefined)}
async function openBarMenu(){const prefs=await settingsStore.get();const template=buildBarMenu({mode:recordingIndicator.getMode(),language:prefs.language,languages:flowFeatures?flowFeatures.languageChoices(prefs):['auto','en'],microphones:reportedMicrophones,microphoneId:prefs.microphoneId,meetingRecording:meetingRecordingActive,handlers:{textMenu:()=>openTextMenuFromBar(),start:()=>sendRecordingCommand('start'),askAI:()=>sendRecordingCommand('command'),stop:()=>sendRecordingCommand('stop'),cancel:()=>sendRecordingCommand('cancel'),notes:()=>{void openNotesPanel().catch(error=>recordDiagnostic('meeting.notes-panel-failed','error',{code:String(error?.message||'error').slice(0,120)}))},microphone:id=>{void saveFromBar({microphoneId:id}).catch(()=>undefined)},language:code=>{void flowFeatures?.setLanguage(code).catch(()=>undefined)},hide:()=>{recordingIndicator.hideAtRest();refreshTrayMenu();recordDiagnostic('bar.hidden-for-hour','info',{result:'success'})},open:()=>{void showMainWindow()},settings:()=>{void Promise.resolve(showMainWindow()).then(()=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('app:navigate','settings')}).catch(()=>undefined)}}});return recordingIndicator.popupMenu(Menu.buildFromTemplate(template))}
// Notices from a running meeting recording, shown on the bar.
const MEETING_NOTICES={'mic-silent':{title:'No sound from your microphone',body:'Check that it is not muted or unplugged.'},'quiet':{title:'Still in the meeting?',body:'Nothing has been heard for 5 minutes.',accept:'Stop and save'},'limit-soon':{title:'Notes stop in 10 minutes',body:'A recording can run for 4 hours.',accept:'Stop and save'},'limit':{title:'Meeting notes saved',body:'The 4-hour limit was reached.'}};
ipcMain.handle('meeting:notice',async(event,kind)=>{if(!ownWindow(event)||typeof kind!=='string'||!Object.hasOwn(MEETING_NOTICES,kind))throw new Error('Invalid meeting notice');const notice=MEETING_NOTICES[kind];showOnBar({title:notice.title,body:notice.body,accept:notice.accept,onClick:notice.accept?()=>sendMeetingCommand('stop'):undefined,timeoutMs:notice.accept?30000:10000});recordDiagnostic('meeting.notice','info',{kind});return{shown:true}});
function setupMeetingDetector(){if(meetingDetector)return meetingDetector;meetingDetector=createMeetingDetector({getForeground:getForegroundApp,isBusy:()=>meetingRecordingActive,notify:({title,onClick,found})=>{if(appSettings?.meetingAutoStart){if(autoStarted)clearTimeout(autoStarted.timer);autoStarted={app:found?.app||'meeting',timer:setTimeout(()=>announceAutoStart(false),20000)};onClick();return}showOnBar({title,body:'Take notes with Syllorbit?',accept:'Take notes',onClick,timeoutMs:30000})},onAccept:found=>{recordDiagnostic('meeting.detected-accepted','info',{app:found.app});void openNotesPanel().catch(error=>recordDiagnostic('meeting.notes-panel-failed','error',{code:String(error?.message||'unknown').slice(0,80)}))}});return meetingDetector}
ipcMain.handle('history:list',async(_event,query='')=>{if(typeof query!=='string'||query.length>500)throw new Error('Invalid history search');return historyStore.list(query)});
ipcMain.handle('history:second-reading',async(event,id,model)=>{
  if(!ownWindow(event)||typeof id!=='string'||id.length>64||!LOCAL_MODELS.has(model)) throw new Error('Invalid comparison request');
  const row=(await historyStore.list()).find(item=>item.id===id);
  if(!row?.recordingName||row.purpose && row.purpose!=='dictation') throw new Error('Choose a saved dictation with audio.');
  const root=path.join(app.getPath('userData'),'recordings');
  const recordingPath=await resolveRecordingPath(root,path.join(root,row.recordingName),fs);
  const prefs=await settingsStore.get();
  const result=await transcriptionWorker.transcribe({id:require('node:crypto').randomUUID(),recordingPath,model,
    language:/^[a-z]{2,3}$/.test(row.language)?row.language:'auto',vocabulary:[]});
  const {secondReading}=require('./second-reading.cjs');
  return {...secondReading(row.text,result.text,prefs.vocabulary,{
    lists:prefs.autoLists!==false && !['bullets','numbered'].includes(prefs.pauseLayout) && prefs.formatting!=='raw',
    topics:prefs.pauseMode!=='strict' && prefs.pauseLayout==='paragraphs' && prefs.formatting==='clean'
  }),alternate:result.text};
});
ipcMain.handle('history:delete',async(_event,id)=>{if(typeof id!=='string'||id.length>64)throw new Error('Invalid history id');return{deleted:await historyStore.remove(id)}});
ipcMain.handle('history:clear',async(event)=>{if(!mainWindow||event.sender!==mainWindow.webContents)throw new Error('History can only be cleared by the application window');const count=await historyStore.clear();recordDiagnostic('history.cleared','info',{transcriptCount:count});return{cleared:true,count}});
ipcMain.handle('recordings:clear',async(event)=>{if(!mainWindow||event.sender!==mainWindow.webContents)throw new Error('Recordings can only be cleared by the application window');if(meetingService?.isRecording()||meetingService?.isBusy())throw new Error('Wait until the meeting has finished, then clear recordings');const recordingsDir=path.join(app.getPath('userData'),'recordings');const clear=createClearRecordingsOperation({recordingsDir,io:fs});let count=0;try{count=await clear()}finally{await forgetDeletedAudio()}recordDiagnostic('recordings.cleared','info',{recordingCount:count});return{cleared:true,count}});
ipcMain.handle('providers:list',async()=>providerVault.list());
ipcMain.handle('providers:save',async(_event,input)=>providerVault.save(input));
ipcMain.handle('providers:set-model',async(_event,{id,model})=>providerVault.setModel(id,model));
ipcMain.handle('providers:remove',async(_event,id)=>{if(typeof id!=='string'||id.length>64)throw new Error('Invalid provider id');return{deleted:await providerVault.remove(id)}});
ipcMain.handle('providers:discover-models',async(_event,id)=>{const provider=(await providerVault.list()).find(item=>item.id===id);if(!provider)throw new Error('Provider was not found');return require('./provider-discovery.cjs').discoverProviderModels({provider,apiKey:await aiProviders.getSecret(id),fetcher:localGuard.fetch})});
function sanitizeRewriteContext(context){if(!context||typeof context!=='object'||Array.isArray(context))return null;const result={};if(typeof context.appName==='string')result.appName=context.appName.slice(0,80);if(['messaging','work','email','other'].includes(context.category))result.category=context.category;if(['formal','casual','very-casual','excited'].includes(context.style))result.style=context.style;return result}
ipcMain.handle('providers:rewrite',async(_event,args)=>{if(!args||typeof args.id!=='string'||args.id.length>64||typeof args.text!=='string'||args.text.length>100000||!['clean','professional','command'].includes(args.mode)||(args.selectedText!==undefined&&(typeof args.selectedText!=='string'||args.selectedText.length>100000)))throw new Error('Invalid rewrite request');return rewriteService().rewrite(args.id,args.text,args.mode,{selectedText:args.selectedText||'',context:sanitizeRewriteContext(args.context)})});
const powershellPath=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
// Spoken PC actions for AI command mode (open apps and sites, search, volume). Only fixed, allow-listed operations run; see pc-actions.cjs.
const runQuiet=(file,args)=>new Promise((resolve,reject)=>execFile(file,args,{timeout:15000},error=>error?reject(new Error('macOS could not complete that action')):resolve()));
// Alarms, timers, reminders, the time, the battery, sums and notes for AI command mode (assistant-tasks.cjs). Something that is due shows on the floating bar and as a notification, beeps until dismissed, and is spoken when the voice is on.
const {createAssistantTasks,sayClock:sayTaskClock,sayDuration:sayTaskDuration}=require('./assistant-tasks.cjs');
const readQuiet=(file,args)=>new Promise((resolve,reject)=>execFile(file,args,{timeout:15000,encoding:'utf8'},(error,stdout)=>error?reject(new Error('macOS could not complete that action')):resolve(String(stdout))));
const ringAlert=require('./ring-alert.cjs').createRingAlert({
  showCard:(card,options)=>recordingIndicator.showPrompt(card,options),
  endCard:()=>recordingIndicator.endSticky(),
  notify:({title,body,silent,onClick})=>{const {Notification}=require('electron');if(!Notification.isSupported())return;const note=new Notification({title,body,silent,icon:trayIconPath()});note.on('click',onClick);note.show()},
  beep:()=>shell.beep(),
  speak:async text=>{if(!speech||!speechEngine.status().downloaded||!(await speechPrefs.get()).spokenReplies||speech.status().status!=='idle')return false;speechAutoPaused=false;await speech.speak({kind:'reply',text});return true},
  stopSpeech:()=>stopSpeech(),
  log:(name,level,data)=>recordDiagnostic(name,level,data)});
function stopRinging(){return ringAlert.silence()}
function ringTask(item,{missed}){
  const when=sayTaskClock(item.at);
  const title=missed?'Missed '+item.kind:item.kind==='alarm'?'Alarm':item.kind==='timer'?'Timer finished':'Reminder';
  const body=item.kind==='reminder'?(missed?item.label+' (was due at '+when+')':item.label):item.kind==='timer'?'Your '+(item.seconds?sayTaskDuration(item.seconds)+' ':'')+'timer'+(item.label?' ('+item.label+')':'')+(missed?' ended at '+when+'.':' is done.'):(missed?'It was set for '+when:'It is '+when)+(item.label?': '+item.label:'')+'.';
  // An alarm keeps beeping for a minute; a timer or reminder gives a few beeps. The card stays until it is dismissed.
  ringAlert.ring({kind:item.kind,title,body,missed,beeps:item.kind==='alarm'?40:5,say:item.kind==='reminder'?'Reminder: '+item.label:item.kind==='timer'?body:'This is your alarm. '+body});
}
const assistantTasks=createAssistantTasks({file:path.join(app.getPath('userData'),'assistant-tasks.json'),io:fs,ring:ringTask,ringing:()=>ringAlert.kind(),silence:()=>ringAlert.silence(),log:(name,level,data)=>recordDiagnostic(name,level,data),
  saveNote:async text=>{if(!scratchpadStore)throw new Error('Notes are not ready yet. Try again in a moment.');await scratchpadStore.save({title:'',text})},
  // pmset prints a line such as "-InternalBattery-0 (id=123)	95%; charging; 0:30 remaining"; a Mac with no battery prints none.
  battery:async()=>{if(!IS_MAC)return null;const found=/(\d{1,3})%;\s*([a-z ]+);/i.exec(await readQuiet('/usr/bin/pmset',['-g','batt']));if(!found)return null;const state=found[2].trim().toLowerCase();return{percent:Number(found[1]),charging:state==='charging'||state==='charged'||state==='finishing charge'?true:state==='discharging'?false:undefined}},
  // The level macOS reports afterwards is what the user is told.
  setVolume:async percent=>{if(!IS_MAC)throw new Error('That is not available on this computer yet.');const level=Math.round(Math.max(0,Math.min(100,percent)));const out=(await readQuiet('/usr/bin/osascript',['-e','set volume output volume '+level,'-e','output volume of (get volume settings)'])).trim();const actual=Number(out);return out&&Number.isFinite(actual)?actual:undefined},
  setBrightness:async()=>{throw new Error('I cannot set the brightness to an exact level on the Mac yet. Use the brightness keys.')}});
const pcActions=(IS_MAC?createMacActions:createPcActions)({tasks:assistantTasks,run:runQuiet,fetchText:url=>localGuard.fetch(url,{signal:AbortSignal.timeout(7000),headers:{'Accept-Language':'en-US,en;q=0.9'}}).then(response=>response.ok?response.text():''),openExternal:url=>shell.openExternal(url),openPath:target=>shell.openPath(target),getPath:name=>app.getPath(name),exists:file=>fsSync.existsSync(file),launch:(file,args)=>{const child=spawn(file,args,{detached:true,stdio:'ignore'});child.once('error',()=>{});child.unref()},powershell:script=>new Promise((resolve,reject)=>execFile(powershellPath,['-NoProfile','-NonInteractive','-Command',script],{windowsHide:true,timeout:15000,maxBuffer:8*1024*1024,encoding:'utf8'},(error,stdout)=>error?reject(new Error('Windows could not complete that action')):resolve(stdout)))});
ipcMain.handle('bridge:info',async event=>{if(!ownWindow(event)||!browserBridge)throw new Error('Browser extension link is not ready');return browserBridgeInfo()});
ipcMain.handle('bridge:regenerate',async event=>{if(!ownWindow(event)||!browserBridge)throw new Error('Browser extension link is not ready');await browserPairing.renew();recordDiagnostic('bridge.pairing','info',{renewed:true});return browserBridgeInfo()});
ipcMain.handle('bridge:open-folder',async event=>{if(!ownWindow(event))throw new Error('Invalid request');const failed=await shell.openPath(browserExtensionFolder());if(failed)throw new Error('The extension folder could not be opened');return true});
const speechReady=event=>{if(!ownWindow(event)||!speech)throw new Error('Read aloud is not ready')};
ipcMain.handle('speech:info',async event=>{speechReady(event);return speechInfo()});
ipcMain.handle('speech:download',async event=>{speechReady(event);await speechEngine.load();return speechInfo()});
ipcMain.handle('speech:preferences',async(event,patch)=>{speechReady(event);if(!patch||typeof patch!=='object'||Array.isArray(patch))throw new Error('Invalid voice settings');const next={};for(const key of ['voice','voiceB','voiceIndic','voiceIndicB','podcastLanguage','speed','spokenReplies','continuous','assistant','pronunciations','readingMode','latinLanguage'])if(patch[key]!==undefined)next[key]=patch[key];const prefs=await speechPrefs.update(next);allowFollowUp=prefs.continuous&&prefs.spokenReplies;if(!allowFollowUp){followUp.cancel();sendRecordingCommand('cancel-follow-up')}if(next.speed!==undefined&&['playing','paused'].includes(speech.status().status))await speech.seek('speed',prefs.speed);return speechInfo()});
ipcMain.handle('speech:save',async event=>{speechReady(event);const saved=await saveSpeechAudio();return{name:saved.name,complete:saved.complete}});
ipcMain.handle('speech:open-folder',async event=>{speechReady(event);await fs.mkdir(audioFolder,{recursive:true});const failed=await shell.openPath(audioFolder);if(failed)throw new Error('The folder could not be opened');return true});
ipcMain.handle('custom:list',async event=>{if(!ownWindow(event)||!customActions)throw new Error('Not ready');return{items:await customActions.list(),max:MAX_CUSTOM}});
ipcMain.handle('custom:save',async(event,items)=>{if(!ownWindow(event)||!customActions||!Array.isArray(items)||items.length>50)throw new Error('Invalid menu items');const saved=await customActions.save(items);recordDiagnostic('custom.save','info',{count:saved.length});return{items:saved,max:MAX_CUSTOM}});
ipcMain.handle('quickmenu:info',async event=>{if(!ownWindow(event)||!quickMenuPrefs)throw new Error('Not ready');return quickMenuInfo()});
ipcMain.handle('quickmenu:update',async(event,patch)=>{if(!ownWindow(event)||!quickMenuPrefs||!patch||typeof patch!=='object'||Array.isArray(patch))throw new Error('Invalid request');const next={};if(typeof patch.enabled==='boolean')next.enabled=patch.enabled;if(typeof patch.shortcut==='string')next.shortcut=patch.shortcut;if(typeof patch.direct==='boolean')next.direct=patch.direct;const saved=await quickMenuPrefs.update(next);configureQuickMenuShortcut(saved.enabled,saved.shortcut);configureDirectShortcuts(saved.direct);const info=await quickMenuInfo();return{...info,moved:Boolean(saved.enabled&&registeredQuickMenuKey&&registeredQuickMenuKey!==saved.shortcut),shortcut:saved.enabled&&registeredQuickMenuKey?registeredQuickMenuKey:info.shortcut}});
ipcMain.handle('speech:test',async(event,which)=>{speechReady(event);const preferences=await speechPrefs.get();speechAutoPaused=false;if(which==='hi'||which==='hi-b'){await speech.speak({kind:'read',voice:which==='hi'?preferences.voiceIndic:preferences.voiceIndicB,text:which==='hi'?'नमस्ते। हार्वियोनिक्स फ़्लो आपको इसी आवाज़ में पढ़कर सुनाएगा।':'और मैं दूसरी आवाज़ हूँ। हम दोनों मिलकर आपको सब कुछ समझाएँगे।'});return speechInfo()}const voice=which==='b'?preferences.voiceB:preferences.voice;await speech.speak({kind:'read',voice,text:which==='b'?'And I am the second host. Together we can explain anything you select.':'Hello. This is the voice Syllorbit will use to read to you.'});return speechInfo()});
ipcMain.handle('speech:stop',async event=>{speechReady(event);stopSpeech();return speechInfo()});
ipcMain.handle('speech:control',async(event,action)=>{speechReady(event);await playbackControl(action);return speechInfo()});
ipcMain.handle('conversation:clear',event=>{speechReady(event);stopSpeech();speech.clearReply();commandTalk?.forget();sendRecordingCommand('cancel-follow-up');return speechInfo()});
ipcMain.handle('actions:run',async(event,text,selected,providerId,target)=>{if(!ownWindow(event)||typeof text!=='string'||text.length>2000||(selected!==undefined&&(typeof selected!=='string'||selected.length>100000))||(providerId!==undefined&&(typeof providerId!=='string'||providerId.length>64)))throw new Error('Invalid action request');if(target?.field==='sensitive')return {handled:true,ok:false,message:'Move away from the protected field first.'};const voiceCommand=speech?parseSpeechCommand(text,{active:speech.status().status!=='idle'}):null;if(voiceCommand&&(!providerId||(!['podcast-short','podcast-full','explain'].includes(voiceCommand.type)&&(voiceCommand.type!=='read'||selected?.trim())))){
    if(voiceCommand.type==='read'&&selected?.trim())commandTalk?.rememberPassage(selected,providerId);
    return runSpeechCommand(voiceCommand,selected||'');
  }
// The selected AI model reads the request first and says what it means (command-conversation.cjs); its answer is checked against the allow-list in pc-actions.cjs. Without a provider, or if it cannot be reached, the fixed phrases are used.
const interruptedReply=replySpeaking&&speech.status().status==='paused';
allowFollowUp=(await speechPrefs.get()).continuous;
const result=commandTalk?await commandTalk.run(text,{selected:selected||'',providerId:providerId||'',target:target||null}):await pcActions.run(text);if(interruptedReply&&result.type!=='speech'&&speechAutoPaused&&replySpeaking)stopSpeech();if(result.type==='forget')speech.clearReply();if(result.handled){recordDiagnostic('command.action',result.ok?'info':'warn',{type:result.type,ok:result.ok,understoodBy:result.understoodBy||'phrases'});if(!result.ok&&result.type!=='menu')showOnBar({title:'Could not do that',body:result.message,timeoutMs:8000});else if(result.confirm){const {action,title,body,accept}=result.confirm;showOnBar({title,body,accept,onClick:()=>{recordDiagnostic('command.power','info',{action});void pcActions.power(action).catch(()=>showOnBar({title:'Could not do that',body:'The computer did not accept the request.',timeoutMs:8000}))},timeoutMs:20000})}}return{handled:Boolean(result.handled),ok:result.ok,type:result.type,message:typeof result.message==='string'?result.message.slice(0,4000):undefined}});
ipcMain.handle('selection:capture',async (event,targetOnly)=>{if(!mainWindow||event.sender!==mainWindow.webContents)throw new Error('Invalid selection capture request');const appInfo=await focusedDestination();let context=null;if(appInfo){const category=classifyApplication(appInfo.process,appInfo.title);let style='formal';try{style=normaliseAppStyles((await settingsStore.get()).appStyles)[category]||'formal'}catch{}appInfo.style=style;context={appName:appInfo.process,category,style}}if(targetOnly===true||!appInfo?.inspected||appInfo.field==='sensitive'||isSelectionCopyUnsafe(appInfo.process))return{text:'',app:appInfo,context};let text='';try{text=await textInserter.captureSelection({lineCopyEditor:copiesLineWithoutSelection(appInfo.process)})}catch{text=''}recordDiagnostic('selection.captured','info',{hasSelection:Boolean(text),byteCount:Buffer.byteLength(text,'utf8')});return{text,app:appInfo,context}});
const jobs=new Map();
const modelDir=process.env.HARVIONYX_MODEL_DIR||path.join(app.getPath('userData'),'models');
// GPU pack: optional NVIDIA libraries that let Whisper run on the graphics card.
let workerEnv={};
const systemTar=path.join(process.env.SystemRoot||'C:\\Windows','System32','tar.exe');
const gpuPack=createGpuPack({dir:path.join(app.getPath('userData'),'gpu-pack'),io:fs,run:(command,args)=>new Promise((resolve,reject)=>{if(command!=='tar')return reject(new Error('Unsupported command'));execFile(systemTar,args,{windowsHide:true,timeout:10*60*1000},error=>error?reject(new Error('Could not unpack the GPU pack')):resolve())})});
async function refreshWorkerEnv(){const pack=await gpuPack.status();let enabled=true;try{enabled=(await settingsStore.get()).gpuAcceleration!==false}catch{}workerEnv={HARVIONYX_DEVICE:enabled&&!IS_MAC?'auto':'cpu',...(pack.installed?{HARVIONYX_CUDA_DIR:pack.dir}:{})};return{installed:pack.installed,busy:pack.busy,files:pack.files,enabled}}
const transcriptionWorker=createTranscriptionWorker({spawn,runtime:transcriptionRuntime,modelDir,extraEnv:()=>workerEnv,idleTimeoutMs:120000});
const gpuStatus=async()=>({...(await refreshWorkerEnv()),lastDevice:transcriptionWorker.lastDevice()});
ipcMain.handle('gpu:status',async event=>{if(!ownWindow(event))throw new Error('Invalid GPU request');return gpuStatus()});
trackOperation('gpu:install',async event=>{if(!ownWindow(event))throw new Error('Invalid GPU request');if(process.platform!=='win32')throw new Error('The GPU pack is only available on Windows');recordDiagnostic('gpu.pack-install','info',{status:'started'});try{const result=await gpuPack.install(progress=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('gpu:progress',{stage:String(progress.stage),message:String(progress.message),received:progress.received,total:progress.total})});recordDiagnostic('gpu.pack-install','info',{status:'installed',files:result.files})}catch(error){recordDiagnostic('gpu.pack-install','error',{code:'gpu-pack-install-failed'});throw error}transcriptionWorker.stop();return gpuStatus()});
ipcMain.handle('gpu:remove',async event=>{if(!ownWindow(event))throw new Error('Invalid GPU request');transcriptionWorker.stop();await new Promise(resolve=>setTimeout(resolve,400));await gpuPack.remove();return gpuStatus()});
const startUpdates=require('./update-host.cjs').register({
  ownWindow:event=>ownWindow(event),window:()=>mainWindow,show:()=>showMainWindow(),
  settings:()=>appSettings||{},quitting:value=>{isQuitting=value},log:recordDiagnostic,
  busy:()=>activeOperations>0||meetingRecordingActive||meetingShortcutPaused||jobs.size>0||['recording','processing'].includes(recordingIndicator.getMode())
});
// One place decides what may leave this PC. See local-only.cjs.
const localGuard=createLocalGuard({enabled:async()=>(await settingsStore.get()).keepEverythingLocal===true});
const aiProviders=localGuard.guardProviders({list:()=>providerVault.list(),getSecret:id=>providerVault.getSecret(id)});
const speechSettings=localGuard.guardSettings({get:()=>settingsStore.get()},{list:()=>providerVault.list()});
function rewriteService(){return createRewriteService({providers:aiProviders,settings:speechSettings,fetcher:localGuard.fetch})}
const cloudTranscriber=createCloudTranscriber({providers:aiProviders,fetcher:localGuard.fetch,readFile:file=>fs.readFile(file),stat:file=>fs.stat(file)});
const pauseProfile=require('./pause-profile.cjs').createPauseProfile({filePath:path.join(app.getPath('userData'),'pause-profile.json'),fs});
const dictationTrace=require('./dictation-trace.cjs').createDictationTrace({directory:path.join(app.getPath('userData'),'diagnostics','dictations'),fs});
const {mergePronunciations}=require('./pronunciation.cjs');
// Stores how one of the user's own terms was heard, so it is recognised next time.
// A choice that cannot be saved must not stop the rest of the start.
async function saveAtStart(patch){try{await settingsStore.update(patch)}catch{recordDiagnostic('settings.save-failed','error',{code:'settings-not-saved-at-start'})}}
async function rememberHeard(pairs){const current=await settingsStore.get();const next=mergePronunciations(current.pronunciations,pairs);if(!next)return;const saved=await settingsStore.update({pronunciations:next});appSettings=saved;if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('flow:event',{type:'settings',settings:saved})}
const dictationPipeline=createDictationPipeline({
  settings:speechSettings,
  repair:(providerId,text,options)=>rewriteService().repairTerms(providerId,text,options),
  pauseProfile,
  rememberHeard,
  saveTrace:trace=>dictationTrace.save(trace),
  localTranscribe:async args=>{const model=require('./local-models.cjs').modelForLanguage(args,modelDir);return{...await transcriptionWorker.transcribe({...args,model}),model}},
  cloud:cloudTranscriber,
  rewrite:(providerId,text,mode,options)=>rewriteService().rewrite(providerId,text,mode,options),
  // Privacy settings are read at the moment of saving: history can be switched off, and
  // a transcript never points at audio that is not kept.
  history:{append:async entry=>{if(!historyStore)return null;const privacy=await settingsStore.get();if(!privacy.saveHistory)return null;return historyStore.append(privacy.saveRecordings?entry:{...entry,recordingName:''})}},
  replaceEmoji:replaceSpokenEmojiCommands,
  getAppContext:getForegroundApp,
  takeScreenContext:()=>flowFeatures?flowFeatures.takeScreenContext():null,
});
async function runWhisper(sender,args){const onProgress=message=>{if(!sender.isDestroyed?.())sender.send('transcription:progress',{id:args.id,message})};const result=await dictationPipeline.process({...args,onProgress});for(const warning of result.warnings)recordDiagnostic('transcription.warning','warn',{code:warning.replace(/[^A-Za-z0-9+._ -]/g,'').slice(0,120)});recordDiagnostic('transcription.completed','info',{engine:result.engine,purpose:args.purpose||'dictation',polished:result.polished,durationMs:result.durationMs,...(result.quality||{})});return result}
ipcMain.handle('transcription:models',async()=>{const modelDir=process.env.HARVIONYX_MODEL_DIR||path.join(app.getPath('userData'),'models');return new Promise((resolve,reject)=>{const p=spawn(transcriptionRuntime.command,[...transcriptionRuntime.prefixArgs,'--list-models'],{windowsHide:true,env:{...process.env,HARVIONYX_MODEL_DIR:modelDir}});let o='',e='';p.stdout.on('data',d=>o+=d);p.stderr.on('data',d=>e+=d);p.on('error',reject);p.on('close',c=>{if(c!==0)return reject(new Error(e||'Transcription runtime unavailable'));try{resolve(JSON.parse(o))}catch{reject(new Error('Model catalog returned invalid JSON'))}})})});
const modelDownloader=createModelDownloader({spawn,jobs,workerRuntime:transcriptionRuntime,script:path.join(__dirname,'../python/transcribe.py'),python:process.env.HARVIONYX_PYTHON||'python',modelDir:process.env.HARVIONYX_MODEL_DIR||path.join(app.getPath('userData'),'models')});
// ---- First-time setup, backup and import ----
const setupRequest=event=>{if(!ownWindow(event)||!onboardingState||!dataTransfer)throw new Error('Invalid setup request')};
ipcMain.handle('onboarding:get',event=>{setupRequest(event);return onboardingState.get()});
ipcMain.handle('onboarding:update',(event,patch)=>{setupRequest(event);return onboardingState.update(patch)});
ipcMain.handle('onboarding:complete',async(event,options)=>{setupRequest(event);const state=await onboardingState.complete({skipped:Boolean(options&&options.skipped)});recordDiagnostic('onboarding.completed','info',{skipped:state.skipped});return state});
ipcMain.handle('onboarding:restart',async event=>{setupRequest(event);recordDiagnostic('onboarding.restarted','info',{});return onboardingState.restart()});
ipcMain.handle('onboarding:dismiss-announcement',event=>{setupRequest(event);return onboardingState.dismissAnnouncement()});
ipcMain.handle('app:info',event=>{setupRequest(event);return{name:BRAND.productName,attribution:BRAND.attribution,publisher:BRAND.publisher,website:BRAND.website,tagline:BRAND.tagline,version:app.getVersion(),platform:process.platform,
  settingsProblem:settingsProblem?{kind:settingsProblem.kind,copy:settingsProblem.copy}:null,
  migration:{status:migrationResult.status,from:migrationResult.source?BRAND.legacyProductName:'',keptOriginalAt:migrationResult.status==='migrated'||migrationResult.status==='already-migrated'?(migrationResult.source||''):''}}});
ipcMain.handle('app:open-link',async(event,id)=>{setupRequest(event);const links={website:BRAND.website,'keys-groq':'https://console.groq.com/keys','keys-nvidia':'https://build.nvidia.com/','ollama':'https://ollama.com/download','nvidia-cuda-terms':'https://docs.nvidia.com/cuda/eula/index.html','nvidia-cudnn-terms':'https://docs.nvidia.com/deeplearning/cudnn/latest/reference/eula.html'};if(!Object.hasOwn(links,id))throw new Error('Unknown link');await shell.openExternal(links[id]);return true});
ipcMain.handle('app:open-notices',async event=>{setupRequest(event);const file=app.isPackaged?path.join(process.resourcesPath,'THIRD_PARTY_NOTICES.md'):path.join(__dirname,'..','THIRD_PARTY_NOTICES.md');const failure=await shell.openPath(file);if(failure)throw new Error('The third-party notices file could not be opened');return true});
ipcMain.handle('system:profile',async(event,downloaded)=>{setupRequest(event);const os=require('node:os');let freeDiskBytes=Infinity;try{const stat=await fs.statfs(app.getPath('userData'));freeDiskBytes=Number(stat.bavail)*Number(stat.bsize)}catch{}let gpu={};try{gpu=await gpuStatus()}catch{}
  const have=Array.isArray(downloaded)?downloaded.filter(id=>LOCAL_MODELS.has(id)).slice(0,16):[];const gpuReady=Boolean(gpu&&gpu.installed&&gpu.enabled);
  return{...recommendModel({memoryBytes:os.totalmem(),cpuCount:os.cpus().length,gpuReady,freeDiskBytes,downloaded:have}),cpuName:String(os.cpus()[0]?.model||'').trim().slice(0,80),freeDiskGb:Number.isFinite(freeDiskBytes)?Math.round(freeDiskBytes/1024**3):null,gpuPackInstalled:Boolean(gpu&&gpu.installed)}});
ipcMain.handle('data:sources',event=>{setupRequest(event);const legacy=BRAND.legacyDataFolders.map(name=>path.join(app.getPath('appData'),name)).find(dir=>path.resolve(dir)!==path.resolve(app.getPath('userData'))&&hasAppData(fsSync,dir))||'';return{sources:IMPORT_SOURCES,legacyFolderFound:Boolean(legacy)}});
ipcMain.handle('data:choose',async(event,sourceId)=>{setupRequest(event);
  if(sourceId==='harvionyx-flow'){const found=BRAND.legacyDataFolders.map(name=>path.join(app.getPath('appData'),name)).find(dir=>path.resolve(dir)!==path.resolve(app.getPath('userData'))&&hasAppData(fsSync,dir));const choice=await dialog.showOpenDialog(mainWindow,{title:'Choose the Harvionyx Flow data folder',defaultPath:found||app.getPath('appData'),properties:['openDirectory']});if(choice.canceled||!choice.filePaths[0])return null;return dataTransfer.preview({kind:'folder',path:choice.filePaths[0]})}
  const filters=sourceId==='syllorbit-backup'?[{name:'Syllorbit backup',extensions:[BRAND.backupExtension]}]:sourceId==='files'?[{name:'Word lists and snippets',extensions:['csv','txt','json']}]:null;
  if(!filters)throw new Error('This import source is not supported');
  const choice=await dialog.showOpenDialog(mainWindow,{title:sourceId==='files'?'Choose a file to import':'Choose a Syllorbit backup',filters,properties:['openFile']});if(choice.canceled||!choice.filePaths[0])return null;return dataTransfer.preview({kind:'file',path:choice.filePaths[0]})});
ipcMain.handle('data:apply',async(event,args)=>{setupRequest(event);if(!args||typeof args.token!=='string'||args.token.length>64||!Array.isArray(args.categories)||args.categories.length>16)throw new Error('Invalid import request');const result=await dataTransfer.apply(args.token,args.categories);appSettings=await settingsStore.get();recordDiagnostic('data.imported','info',result.added);return result});
ipcMain.handle('data:undo',async event=>{setupRequest(event);const undone=await dataTransfer.undoLastImport();if(undone){appSettings=await settingsStore.get();recordDiagnostic('data.import-undone','info',{})}return undone});
ipcMain.handle('data:can-undo',event=>{setupRequest(event);return dataTransfer.canUndo()});
ipcMain.handle('data:export',async event=>{setupRequest(event);const choice=await dialog.showSaveDialog(mainWindow,{title:'Save a Syllorbit backup',defaultPath:path.join(app.getPath('documents'),`Syllorbit-Backup-${new Date().toISOString().slice(0,10)}.${BRAND.backupExtension}`),filters:[{name:'Syllorbit backup',extensions:[BRAND.backupExtension]}]});if(choice.canceled||!choice.filePath)return null;const result=await dataTransfer.exportBackup(choice.filePath);recordDiagnostic('data.exported','info',result.counts);return{...result,name:path.basename(result.path)}});
ipcMain.handle('transcription:download',(event,args)=>modelDownloader.download({sender:event.sender,args}));
ipcMain.handle('transcription:remove-model',(event,model)=>{if(!fromAppWindow(event))throw new Error('Invalid model request');if(jobs.size||activeOperations>0)throw new Error('Wait until the current transcription or download has finished');return require('./local-models.cjs').removeModel(model,process.env.HARVIONYX_MODEL_DIR||path.join(app.getPath('userData'),'models'))});
trackOperation('transcription:run',async(event,args)=>{if(!args||typeof args.id!=='string'||args.id.length>100||!(args.model===''||LOCAL_MODELS.has(args.model))||typeof args.recordingPath!=='string'||!ALLOWED_LANGUAGES.has(args.language||'auto')||!Array.isArray(args.vocabulary)||args.vocabulary.length>200||args.vocabulary.some(item=>typeof item!=='string'||!item.trim()||item.trim().length>80)||(args.purpose!==undefined&&!['dictation','command','meeting'].includes(args.purpose))||(args.durationSeconds!==undefined&&(!Number.isFinite(args.durationSeconds)||args.durationSeconds<0||args.durationSeconds>86400)))throw new Error('Invalid transcription request');const recordings=path.join(app.getPath('userData'),'recordings'),target=await resolveRecordingPath(recordings,args.recordingPath,fs);const st=await fs.stat(target);if(!st.isFile()||!st.size)throw new Error('Recording is missing or empty');return runWhisper(event.sender,{id:args.id,model:args.model,language:args.language||'auto',vocabulary:args.vocabulary,purpose:args.purpose||'dictation',durationSeconds:args.durationSeconds,pauses:sanitizeTimeline(args.pauses),audioChunks:sanitizeAudioChunks(args.audioChunks),recordingPath:target}).then(async result=>{/* Audio is kept only when the user chose to keep it. Only audio captured in this session is removed, and only once it has been transcribed: imported files, meeting audio and failed dictations stay. */if((args.purpose||'dictation')!=='meeting'&&freshRecordings.has(target)){try{if(!(await settingsStore.get()).saveRecordings){await fs.unlink(target);freshRecordings.delete(target)}}catch{}}return result})});
// Pause-aligned WAV pieces of the recording, prepared by the app window for cloud speech recognition.
function sanitizeAudioChunks(value){if(!Array.isArray(value)||value.length<2||value.length>80)return null;const out=[];let last=0;for(const piece of value){if(!piece||!Number.isFinite(piece.start)||!Number.isFinite(piece.end)||piece.start<last-0.01||piece.end<=piece.start||piece.end-piece.start>60||!(piece.bytes instanceof Uint8Array)||piece.bytes.byteLength<=44||piece.bytes.byteLength>2*1024*1024)return null;const bytes=Buffer.from(piece.bytes.buffer,piece.bytes.byteOffset,piece.bytes.byteLength);if(bytes.subarray(0,4).toString('latin1')!=='RIFF'||bytes.subarray(8,12).toString('latin1')!=='WAVE')return null;out.push({start:piece.start,end:piece.end,bytes});last=piece.end}return out}
const fromAppWindow=event=>BrowserWindow.getAllWindows().some(win=>!win.isDestroyed()&&win.webContents===event.sender)&&!recordingIndicator.acceptsSender(event.sender);
// Dictation traces (opt-in, on this device only) and the learned pause profile.
ipcMain.handle('trace:list',async event=>{if(!fromAppWindow(event))throw new Error('Invalid trace request');return dictationTrace.list()});
ipcMain.handle('trace:get',async(event,id)=>{if(!fromAppWindow(event))throw new Error('Invalid trace request');return dictationTrace.get(id)});
ipcMain.handle('trace:clear',async event=>{if(!fromAppWindow(event))throw new Error('Invalid trace request');return dictationTrace.clear()});
ipcMain.handle('pause-profile:get',async event=>{if(!fromAppWindow(event))throw new Error('Invalid request');const prefs=await settingsStore.get();return{...(await pauseProfile.summary()),thresholds:await pauseProfile.thresholds(prefs.pauseSeconds)}});
ipcMain.handle('pause-profile:clear',async event=>{if(!fromAppWindow(event))throw new Error('Invalid request');await pauseProfile.clear();return{cleared:true}});
// Teach a term by voice: hears a short clip with no dictionary hints and
// returns what the recogniser wrote. The clip is deleted straight away.
trackOperation('pronunciation:hear',async(event,{bytes,mimeType}={})=>{if(!fromAppWindow(event)||(!Buffer.isBuffer(bytes)&&!(bytes instanceof Uint8Array)))throw new Error('Invalid request');const data=Buffer.from(bytes);if(data.length<200||data.length>4*1024*1024)throw new Error('Recording is empty or too long');let ext;if(String(mimeType).includes('webm')&&data.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])))ext='webm';else if(String(mimeType).includes('ogg')&&data.subarray(0,4).toString()==='OggS')ext='ogg';else throw new Error('Recording format validation failed');const dir=await fs.mkdtemp(path.join(app.getPath('temp'),'hvx-teach-'));const file=path.join(dir,`clip.${ext}`);try{await fs.writeFile(file,data,{flag:'wx'});const prefs=await speechSettings.get();const language=ALLOWED_LANGUAGES.has(prefs.language)?prefs.language:'auto';let result;if(prefs.transcriptionEngine==='cloud'&&prefs.transcriptionProviderId)result=await cloudTranscriber.transcribe(prefs.transcriptionProviderId,file,{language,vocabulary:[],model:prefs.cloudTranscriptionModel||''});else{if(!LOCAL_MODELS.has(prefs.localModel))throw new Error('Download a local model or choose cloud transcription first');result=await transcriptionWorker.transcribe({id:`teach-${Date.now()}`,model:prefs.localModel,language,vocabulary:[],recordingPath:file})}return{text:typeof result?.text==='string'?result.text.trim().slice(0,200):''}}finally{await fs.rm(dir,{recursive:true,force:true}).catch(()=>undefined)}});
ipcMain.handle('transcription:cancel',async(_event,{id})=>{if(transcriptionWorker.cancel(id))return{cancelled:true};const p=jobs.get(id);if(!p){dictationPipeline.cancelQueued(id);return{cancelled:false}}p.kill();jobs.delete(id);return{cancelled:true}});
ipcMain.handle('dictation:draft',(event,action='get')=>{
  if(!ownWindow(event)||!['get','copy','discard'].includes(action))throw new Error('Invalid draft request');
  const draft=writingTarget.draft();
  if(action==='copy'&&draft)require('electron').clipboard.writeText(draft.text);
  if(action==='discard'){writingTarget.clearDraft();return null}
  return draft?{text:draft.text,title:draft.title,createdAt:draft.createdAt}:null;
});
ipcMain.handle('dictation:paste-last',async event=>{if(!mainWindow||event.sender!==mainWindow.webContents)throw new Error('Invalid paste request');return pasteLastTranscript()});
async function pasteLastTranscript(){const text=dictationPipeline.lastText();if(!text){recordDiagnostic('dictation.paste-last-empty','info',{result:'empty'});return{inserted:false}}try{const result=await writingTarget.deliverHere(text);recordDiagnostic('dictation.paste-last','info',{result:result.inserted?'success':'draft'});return result}catch(error){recordDiagnostic('text.insert.failed','error',{code:'paste-last-failed'});throw error}}
const PASTE_LAST_ACCELERATOR='Alt+Shift+Z';let pasteLastRegistered=false;
function configurePasteLastShortcut(enabled){try{if(pasteLastRegistered&&!enabled){globalShortcut.unregister(PASTE_LAST_ACCELERATOR);pasteLastRegistered=false}else if(!pasteLastRegistered&&enabled){pasteLastRegistered=globalShortcut.register(PASTE_LAST_ACCELERATOR,()=>{void pasteLastTranscript().catch(()=>{})});if(!pasteLastRegistered)recordDiagnostic('shortcut.paste-last-unavailable','warn',{code:'accelerator-in-use',shortcut:PASTE_LAST_ACCELERATOR})}}catch{pasteLastRegistered=false;recordDiagnostic('shortcut.paste-last-unavailable','warn',{code:'registration-failed'})}}
let registeredAICommandKey=null;
function configureAICommandShortcut(enabled,key){try{if(registeredAICommandKey){globalShortcut.unregister(registeredAICommandKey);registeredAICommandKey=null}const targetKey=key||'Shift+CapsLock';if(enabled&&targetKey&&targetKey!=='Shift+CapsLock'){const ok=globalShortcut.register(targetKey,()=>{emitShortcutEvent({type:'command-toggle'})});if(ok)registeredAICommandKey=targetKey;else recordDiagnostic('shortcut.ai-command-unavailable','warn',{code:'accelerator-in-use',shortcut:targetKey})}}catch{registeredAICommandKey=null}}
ipcMain.handle('learned:export',async event=>{
  if(!ownWindow(event))throw new Error('Invalid export request');
  const words=(await settingsStore.get()).learnedWords||[];
  // Quoted, and never starting with a character a spreadsheet would run as a formula.
  const cell=value=>`"${String(value??'').replace(/^[=+\-@\t\r]/,"'$&").replace(/"/g,'""')}"`;
  const choice=await dialog.showSaveDialog(mainWindow,{title:'Export learned corrections',defaultPath:path.join(app.getPath('documents'),'Syllorbit learned corrections.csv'),filters:[{name:'CSV',extensions:['csv']}]});
  if(choice.canceled||!choice.filePath)return{exported:false};
  await fs.writeFile(choice.filePath,`\uFEFF${[['Heard','Written as','App','Learned on'],...words.map(item=>[item.from,item.to,item.app,item.at])].map(row=>row.map(cell).join(',')).join('\r\n')}\r\n`,'utf8');
  return{exported:true,name:path.basename(choice.filePath)};
});
ipcMain.handle('recordings:list',async()=>{const dir=path.join(app.getPath('userData'),'recordings');await fs.mkdir(dir,{recursive:true});return Promise.all((await fs.readdir(dir,{withFileTypes:true})).filter(x=>x.isFile()&&['.webm','.ogg','.wav','.mp3','.m4a','.flac','.mp4','.mov','.mkv'].includes(path.extname(x.name).toLowerCase())&&!x.name.startsWith('live-')).map(async x=>{const file=path.join(dir,x.name);let savedAt='';try{savedAt=(await fs.stat(file)).mtime.toISOString()}catch{}return{name:x.name,path:file,savedAt}})).then(items=>items.sort((a,b)=>b.savedAt.localeCompare(a.savedAt)))});
ipcMain.handle('recording:read',async(_event,filePath)=>{if(typeof filePath!=='string')throw new Error('Invalid recording path');const root=path.join(app.getPath('userData'),'recordings'),target=await resolveRecordingPath(root,filePath,fs);const b=await fs.readFile(target);if(!b.length||b.length>250*1024*1024)throw new Error('Invalid recording file');return b});
ipcMain.handle('recording:delete',async(_event,filePath)=>{if(typeof filePath!=='string')throw new Error('Invalid recording path');const root=path.join(app.getPath('userData'),'recordings'),target=await resolveRecordingPath(root,filePath,fs);await fs.unlink(target);await forgetDeletedAudio();return{deleted:true}});
ipcMain.handle('clipboard:write',async(_event,text)=>{if(typeof text!=='string'||text.length>1000000)throw new Error('Invalid clipboard text');require('electron').clipboard.writeText(text);return{copied:true}});
ipcMain.handle('text:insert',async(event,text,command)=>{if(typeof text!=='string'||!text.trim()||text.length>1000000)throw new Error('Invalid text for insertion');if(recordingIndicator.acceptsSender(event.sender)||!BrowserWindow.getAllWindows().some(win=>!win.isDestroyed()&&win.webContents===event.sender))throw new Error('Text insertion request is not from the application window');try{const isDictation=text===dictationPipeline.lastText();const result=command?await insertAtTarget(text,command.target||null):await writingTarget.deliver(text);if(result.inserted)recordingIndicator.say(result.app?`Paste requested in ${result.app}`:'Paste requested');if(!result.inserted){recordDiagnostic('text.insert.draft','info',{reason:result.reason});dictationPipeline.rememberText(text);return result}if(command)commandTalk?.written(String(command.request||'').slice(0,2000),text);if(isDictation)void flowFeatures?.afterInsert(text).catch(()=>undefined);else{dictationPipeline.rememberText(text);dictationPipeline.clearUnpolished()}recordDiagnostic('text.insert.success','info',{result:'success',byteCount:Buffer.byteLength(text,'utf8')});return result}catch(error){recordDiagnostic('text.insert.failed','error',{code:'windows-paste-failed'});throw error}});
const DIAGNOSTIC_EVENTS=new Set(['recording.state','recording.failed','transcription.failed','model.download.failed','text.insert.failed']);
ipcMain.handle('diagnostics:record',async(event,payload)=>{if(!BrowserWindow.getAllWindows().some(win=>!win.isDestroyed()&&win.webContents===event.sender)||!payload||!DIAGNOSTIC_EVENTS.has(payload.event)||!['info','warn','error'].includes(payload.level||'info'))throw new Error('Invalid diagnostic event');await diagnostics.record(payload.event,payload.level||'info',payload.details);return{recorded:true}});
ipcMain.handle('diagnostics:get',async()=>{const shortcut=shortcutController.status(),permission=readMicrophonePermissionStatus(systemPreferences);recordDiagnostic('microphone.permission','info',{permission});return{electronVersion:process.versions.electron,platform:process.platform,architecture:process.arch,electronSandbox:true,helper:{available:fsSync.existsSync(hookPath),running:shortcut.helperRunning},shortcut,microphone:{permission}}});
ipcMain.handle('diagnostics:export',async(event)=>{if(!BrowserWindow.getAllWindows().some(win=>!win.isDestroyed()&&win.webContents===event.sender))throw new Error('Invalid diagnostic export request');const source=path.join(app.getPath('userData'),'diagnostics','events.jsonl');let contents='';for(const file of [`${source}.1`,source]){try{contents+=(await fs.readFile(file,'utf8'))}catch(error){if(error.code!=='ENOENT')throw error}}const choice=await dialog.showSaveDialog({title:'Export Syllorbit diagnostics',defaultPath:path.join(app.getPath('downloads'),`Syllorbit-Diagnostics-${new Date().toISOString().slice(0,10)}.jsonl`),filters:[{name:'JSON Lines',extensions:['jsonl']}]});if(choice.canceled||!choice.filePath)return{exported:false};await fs.writeFile(choice.filePath,contents,{encoding:'utf8',flag:'w'});return{exported:true,path:choice.filePath}});
ipcMain.handle('transcription:status',async()=>new Promise(resolve=>{const p=spawn(transcriptionRuntime.command,[...transcriptionRuntime.prefixArgs,'--runtime-status'],{windowsHide:true});let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);p.on('error',e=>resolve({available:false,error:e.message}));p.on('close',code=>{try{const result=JSON.parse(out);resolve({...result,available:code===0&&result.available})}catch{resolve({available:false,error:err.slice(-500)||`Transcription runtime exited ${code}`})}})}));
app.whenReady().then(async()=>{
  if(!hasSingleInstanceLock){app.quit();return}
  testMark('app-ready');
  installApplicationMenu();
  recordDiagnostic('app.ready','info',{version:process.versions.electron});
  session.defaultSession.setPermissionCheckHandler((webContents,permission)=>shouldGrantMediaPermission(webContents,mainWindow,permission,{meetingCaptureAllowed}));
  session.defaultSession.setPermissionRequestHandler((webContents,permission,callback)=>callback(shouldGrantMediaPermission(webContents,mainWindow,permission,{meetingCaptureAllowed})));
  session.defaultSession.setDisplayMediaRequestHandler(async(request,callback)=>{const trustedFrame=request.frame?.top===mainWindow?.webContents.mainFrame;if(!meetingCaptureAllowed||!trustedFrame||!request.audioRequested){callback(null);return}try{const sources=await desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:0,height:0}});if(!sources.length){callback(null);return}callback({video:sources[0],audio:'loopback'})}catch{callback(null)}});
  historyStore=createHistoryStore(path.join(app.getPath('userData'),'history.json'),fs);
  meetingNotesStore=createMeetingNotesStore(path.join(app.getPath('userData'),'meeting-notes.json'),fs);
  scratchpadStore=createScratchpadStore(path.join(app.getPath('userData'),'scratchpad.json'),fs);
  flowFeatures=createFlowFeatures({
    globalShortcut,
    readContext:async()=>{if(!fsSync.existsSync(hookPath))return null;const out=(await runHelper(['--context'],2500)).trim();const parsed=JSON.parse(out);if(parsed&&typeof parsed==='object'&&IS_MAC&&typeof parsed.process==='string')parsed.process=macProcessName(parsed.process);return parsed&&typeof parsed==='object'?parsed:null},
    sendUndo:()=>runHelper(['--undo'],3000),
    textInserter,
    writing:writingTarget,
    pipeline:dictationPipeline,
    getSettings:()=>settingsStore.get(),
    updateSettings:async patch=>{const next=await settingsStore.update(patch);appSettings=next;return next},
    getHistory:()=>historyStore,
    scratchpad:()=>scratchpadStore,
    rewrite:(providerId,text,mode,options)=>rewriteService().rewrite(providerId,text,mode,options),
    captureSelection:async()=>{const appInfo=await focusedDestination();let context=null;if(appInfo){const category=classifyApplication(appInfo.process,appInfo.title);let style='formal';try{style=normaliseAppStyles((await settingsStore.get()).appStyles)[category]||'formal'}catch{}appInfo.style=style;context={appName:appInfo.process,category,style}}if(!appInfo?.inspected||appInfo.field==='sensitive'||isSelectionCopyUnsafe(appInfo.process))return{text:'',context};let text='';try{text=await textInserter.captureSelection({lineCopyEditor:copiesLineWithoutSelection(appInfo.process)})}catch{text=''}return{text,context,target:appInfo}},
    indicator:recordingIndicator,
    notify:({title,body,onClick,accept})=>showOnBar({title,body,accept:accept||(onClick?'Open':''),onClick,timeoutMs:onClick?12000:6000}),
    sendToRenderer:(channel,payload)=>{if(mainWindow&&!mainWindow.isDestroyed()&&!mainWindow.webContents.isLoadingMainFrame())mainWindow.webContents.send(channel,payload)},
    sendRecordingCommand,
    showScratchpad:()=>{void Promise.resolve(showMainWindow()).then(()=>{if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('app:navigate','scratchpad')})},
    diagnostic:(name,level,data)=>recordDiagnostic(name,level,data),
  });
  flowFeatures.registerIpc(ipcMain,sender=>Boolean(mainWindow&&!mainWindow.isDestroyed()&&sender===mainWindow.webContents));
  const existingUserAtLaunch=migrationResult.status==='migrated'||migrationResult.status==='already-migrated'||hasAppData(fsSync,app.getPath('userData'));
  settingsStore=createSettingsStore(path.join(app.getPath('userData'),'settings.json'),fs);
  onboardingState=createOnboardingState({filePath:path.join(app.getPath('userData'),'onboarding.json'),io:fs,isExistingUser:async()=>existingUserAtLaunch});
  try{const setup=await onboardingState.ensure();recordDiagnostic('onboarding.state','info',{status:setup.status,step:setup.step,existingUser:setup.existingUser})}catch{recordDiagnostic('onboarding.state-failed','error',{code:'onboarding-state-unwritable'})}
  dataTransfer=createDataTransfer({userDataDir:app.getPath('userData'),settings:settingsStore,io:fs,appVersion:app.getVersion()});
  providerVault=createProviderVault(path.join(app.getPath('userData'),'providers.json'),safeStorage,fs);
  meetingNotesAI=createMeetingNotesAI({providers:aiProviders,fetcher:localGuard.fetch,index:passageIndex});
  setupMeetings();
  browserPairing=createPairingStore({file:path.join(app.getPath('userData'),'browser-extension.json'),io:fs});
  const voiceFolder=path.join(app.getPath('userData'),'voices');
  speechPrefs=createSpeechPreferences({file:path.join(app.getPath('userData'),'speech.json'),io:fs});
  speechEngine=createSpeechEngine({cacheDir:voiceFolder,modelFile:path.join(voiceFolder,'onnx-community','Kokoro-82M-v1.0-ONNX','onnx','model.onnx'),exists:file=>fsSync.existsSync(file),spawn:()=>{const child=require('electron').utilityProcess.fork(path.join(__dirname,'speech-worker.cjs'),[],{serviceName:'Syllorbit voice',stdio:'ignore'});return{post:message=>child.postMessage(message),onMessage:handler=>child.on('message',handler),onExit:handler=>child.on('exit',handler),kill:()=>child.kill()}}});
  speechSpeaker=createSpeaker({BrowserWindow,ipcMain});
  // Saved audio goes to Music\Syllorbit. Anyone who already has a Music\Harvionyx Flow
  // folder keeps using it, so earlier files stay where they expect them.
  {const legacyAudio=path.join(app.getPath('music'),BRAND.legacyProductName),brandAudio=path.join(app.getPath('music'),BRAND.productName);audioFolder=fsSync.existsSync(legacyAudio)&&!fsSync.existsSync(brandAudio)?legacyAudio:brandAudio}
  speech=createSpeechService({engine:speechEngine,player:speechSpeaker,preferences:()=>speechPrefs.get(),onState:onSpeechState,saver:createAudioSaver({folder:audioFolder,io:fs}),writeScript:async(kind,text,language)=>(await rewriteService().rewrite(await resolveProvider(speechSettings,aiProviders),scriptInstruction(kind,language),'command',{selectedText:text})).text});
  customActions=createCustomActions({file:path.join(app.getPath('userData'),'custom-actions.json'),io:fs});
  actionRunner=createActionRunner({settings:speechSettings,providers:aiProviders,custom:customActions,rewrite:(providerId,text,mode,options)=>rewriteService().rewrite(providerId,text,mode,options)});
  quickMenuPrefs=createQuickMenuPreferences({file:path.join(app.getPath('userData'),'quick-menu.json'),io:fs});
  quickMenu=createQuickMenu({BrowserWindow,screen:require('electron').screen,ipcMain,actions:actionRunner,capture:captureMenuSelection,destination:focusedDestination,insert:insertAtTarget,copy:value=>require('electron').clipboard.writeText(value),notify:({title,body})=>showOnBar({title,body,timeoutMs:8000}),log:recordDiagnostic,speak:async(kind,text)=>{speechAutoPaused=false;const result=await runSpeechCommand({type:kind},text);if(result&&result.ok&&/^Downloading/.test(result.message||''))showOnBar({title:'Downloading the voice',body:'About 330 MB, first time only. Try again in a few minutes.',timeoutMs:10000})}});
  commandTalk=createCommandConversation({pcActions,
    preferences:async()=>(await speechPrefs.get()).assistant,
    learn:async(category,mode)=>{
      const prefs=require('./response-plan.cjs').preferences((await speechPrefs.get()).assistant);
      if(prefs.learn)await speechPrefs.update({assistant:{...prefs,learned:{...prefs.learned,[category]:mode}}});
    },
    ...require('./response-plan.cjs').createLanguageTools(rewriteService()),
    menu:actionRunner,speakItems:QUICK_SPEAK_ITEMS,speakSelection:(id,text)=>runSpeechCommand({type:id},text),say:async text=>{speechAutoPaused=false;return speech.speak({kind:'reply',text})},stopSpeaking:()=>{stopRinging();stopSpeech()},voiceReady:async()=>Boolean(speech&&speechEngine.status().downloaded&&(await speechPrefs.get()).spokenReplies),insert:insertAtTarget,copy:value=>require('electron').clipboard.writeText(value),show:showOnBar,listen:()=>{if(allowFollowUp&&speech.status().kind==='reply')followUp.arm()},log:recordDiagnostic});
  void quickMenuPrefs.get().then(saved=>{configureQuickMenuShortcut(saved.enabled,saved.shortcut);configureDirectShortcuts(saved.direct)});
  // Saved alarms, timers and reminders start being watched; the clock is looked at again when the Mac wakes.
  void assistantTasks.start();
  try{require('electron').powerMonitor.on('resume',()=>{void assistantTasks.refresh()})}catch{}
  browserBridge=createBrowserBridge({http:require('node:http'),speech,actions:actionRunner,pairing:browserPairing,settings:speechSettings,providers:aiProviders,version:app.getVersion(),log:recordDiagnostic,rewrite:(providerId,text,mode,options)=>rewriteService().rewrite(providerId,text,mode,options)});
  void browserBridge.start();
  // Short clips cut for the live draft are removed as soon as they are read;
  // any left by a crash go now.
  try{const dir=path.join(app.getPath('userData'),'recordings');for(const name of await fs.readdir(dir))if(/^live-.*\.(?:webm|ogg)$/.test(name))await fs.unlink(path.join(dir,name)).catch(()=>undefined)}catch{/* no recordings yet */}
  // Notes from an earlier version are converted once, with the original file kept beside them.
  try{const upgrade=await meetingNotesStore.migrate();if(upgrade.migrated)recordDiagnostic('meeting.notes-upgraded','info',{count:upgrade.count,unreadable:upgrade.unreadable})}catch{recordDiagnostic('meeting.notes-upgrade-failed','error',{code:'meeting-notes-left-unchanged'})}
  try{const recovered=await meetingNotesStore.recoverInterrupted();if(recovered)recordDiagnostic('meeting.recovered-interrupted','warn',{count:recovered})}catch{recordDiagnostic('meeting.recovery-failed','error',{code:'meeting-notes-unreadable'})}
  settingsProblem=await settingsStore.problem();
  if(settingsProblem)recordDiagnostic('settings.recovered','warn',{code:`settings-${settingsProblem.kind}`});
  appSettings=await settingsStore.get();
  startUpdates();
  try{await refreshWorkerEnv()}catch{}
  // A file that could not be opened says nothing about the sign-in entry, so that stays as it is.
  try { if(settingsProblem?.kind!=='unreadable')configureWindowsLogin({app,settings:appSettings}); }
  catch(error) { appSettings={...appSettings,launchAtLogin:false};await saveAtStart({launchAtLogin:false});recordDiagnostic('startup.configuration-failed','error',{code:'login-item-configuration-failed'}); }
  launchHidden=isHiddenStartup({app,argv:process.argv});
  // First-time setup must be seen: never start hidden while it is unfinished.
  try{if((await onboardingState.get()).required)launchHidden=false}catch{}
  const runRetention=async()=>{try{const current=await settingsStore.get();const removed=await applyRetention({retentionDays:current.retentionDays,history:historyStore,recordingsDir:path.join(app.getPath('userData'),'recordings'),keepRecordings:()=>meetingService.keepPaths(),io:fs});const expired=await meetingService.enforceDeadline();if(expired)recordDiagnostic('meeting.audio-expired','info',{count:expired});if(removed.history||removed.recordings)recordDiagnostic('privacy.retention-applied','info',removed)}catch{recordDiagnostic('privacy.retention-failed','warn',{code:'retention-failed'})}};
  void runRetention();setInterval(()=>void runRetention(),6*60*60*1000).unref?.();
  if(appSettings.floatingBarPosition)recordingIndicator.loadPosition(appSettings.floatingBarPosition);
  recordingIndicator.setAICommandEnabled(appSettings.aiCommandShortcutEnabled);
  recordingIndicator.setTheme('dark');
  recordingIndicator.setMode('resting');
  createTray();
  if(launchHidden)recordDiagnostic('app.background-started','info',{source:'windows-login'});
  await createWindow({show:!launchHidden});
  if(IS_MAC){
    // macOS asks once for the microphone and for Accessibility (typing and the hold key).
    try{void systemPreferences.askForMediaAccess('microphone').catch(()=>false)}catch{}
    let trusted=false;try{trusted=systemPreferences.isTrustedAccessibilityClient(true)}catch{}
    recordDiagnostic('mac.accessibility','info',{trusted});
    // The shortcut controller keeps retrying the hold key until Accessibility is allowed.
  }
  const savedShortcut=appSettings;
  activeShortcut=savedShortcut.shortcut;
  try {
    shortcutController.start(savedShortcut.shortcut,savedShortcut.shortcutMode);
    recordDiagnostic('shortcut.registered','info',{shortcut:savedShortcut.shortcut,mode:savedShortcut.shortcutMode,result:'success',helperAvailable:fsSync.existsSync(hookPath)});
  } catch(error) {
    recordDiagnostic('shortcut.registration-failed','error',{code:'startup-shortcut-failed',shortcut:savedShortcut.shortcut,mode:savedShortcut.shortcutMode});
    emitShortcutEvent({type:'error',message:String(error)});
    const fallback={shortcut:'Control+Shift+Space',shortcutMode:'toggle'};
    await saveAtStart(fallback);
    appSettings={...appSettings,...fallback};
    activeShortcut=fallback.shortcut;
    try {
      shortcutController.start(fallback.shortcut,fallback.shortcutMode);
      recordDiagnostic('shortcut.fallback-registered','warn',{shortcut:fallback.shortcut,mode:fallback.shortcutMode,result:'success'});
    } catch(fallbackError) {
      recordDiagnostic('shortcut.fallback-failed','error',{code:'default-toggle-conflict'});
      emitShortcutEvent({type:'error',message:String(fallbackError)});
    }
  }
  configurePasteLastShortcut(appSettings.pasteLastShortcutEnabled);
  configureAICommandShortcut(appSettings.aiCommandShortcutEnabled,appSettings.aiCommandShortcutKey);
  flowFeatures?.configure(appSettings);
  setupMeetingDetector().setEnabled(appSettings.meetingDetection!==false);
  recordDiagnostic('keyboard-helper.status','info',{helperAvailable:fsSync.existsSync(hookPath),status:shortcutController.status().helperRunning?'running':'not-running'});
  refreshTrayMenu();
  app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)void createWindow({show:true});else showMainWindow()});
}).catch(error=>{
  recordDiagnostic('app.startup-failed','error',{code:'app-ready-rejected'});
  testMark(`app-ready-error ${error.stack||error}`);
  process.exitCode=1;
});

// Notes typed just before closing and the last sound of a recording are
// written before the app ends. Sound already on disk is offered for recovery.
let savedBeforeQuit=false;
app.on('will-quit',event=>{
  if(!savedBeforeQuit&&meetingService){
    savedBeforeQuit=true;event.preventDefault();
    const timeout=new Promise(resolve=>setTimeout(resolve,3000));
    void Promise.race([Promise.allSettled([meetingService.suspend(),meetingNotesStore.settled()]),timeout]).then(()=>app.quit());
    return;
  }
  recordDiagnostic('app.shutdown','info',{status:'will-quit'});
  browserBridge?.stop();
  assistantTasks.stop();stopRinging();
  configureQuickMenuShortcut(false,null);configureDirectShortcuts(false);quickMenu?.close();speech?.stop();speechEngine?.dispose();speechSpeaker?.close();
  meetingCaptureAllowed=false;
  shortcutController.stop();
  configurePasteLastShortcut(false);
  configureAICommandShortcut(false,null);
  flowFeatures?.dispose();
  recordingIndicator.close();
  if(tray&&!tray.isDestroyed())tray.destroy();
  transcriptionWorker.stop();
  for(const child of jobs.values())child.kill();
  jobs.clear();
});
app.on('window-all-closed',()=>{if(appSettings?.closeToTray)return;if(process.platform!=='darwin')app.quit()});

