-- Loaded only with an isolated INI, generated RPP and Dummy Audio.
local r=reaper
local dir=debug.getinfo(1,'S').source:match("^@(.+[\\/])[^\\/]+$")
local input=r.GetProjectName(0):lower()
local _,project=r.EnumProjects(-1)
local function norm(path) return path:lower():gsub('\\','/'):gsub('/$','') end
if r.EnumProjects(1) or norm(project)~=norm(dir..input)
    or norm(r.GetResourcePath())~=norm(dir..'device')
    or not ({['studio.rpp']=1,['edited.rpp']=1,['reopened.rpp']=1})[input] then return end
local out=assert(io.open(dir..input..'.tsv','w'))
local function log(...)
  local row={...}
  for i,v in ipairs(row) do row[i]=tostring(v) end
  out:write(table.concat(row,'\t'),'\n')
  out:flush()
end
local function finish(err)
  r.OnStopButton()
  log(err and 'ERROR' or 'DONE',err or '')
  out:close()
  if not err or r.IsProjectDirty(0)==0 then r.Main_OnCommand(40004,0) end
end
local function run(fn)
  local ok,err=pcall(fn)
  if not ok then finish(err) end
end
local master=r.GetMasterTrack(0)
local function isolated()
  local ok,mode=r.GetAudioDeviceInfo('MODE')
  local _,rate=r.GetAudioDeviceInfo('SRATE')
  assert(ok and mode=='Dummy Audio' and tonumber(rate)==48000,'Expected 48 kHz Dummy Audio')
  assert(r.GetMediaTrackInfo_Value(master,'B_MUTE')==1,'Master not muted')
end
local function track(i) return assert(r.GetTrack(0,i)) end
local names={'Drum stem','Harmony stem','Music bus'}
local function edit()
  assert(r.CountTracks(0)==0)
  assert(r.SetTempoTimeSigMarker(0,-1,0,-1,-1,120,4,4,false))
  assert(r.SetTempoTimeSigMarker(0,-1,4,-1,-1,120,3,4,false))
  assert(r.SetTempoTimeSigMarker(0,-1,7,-1,-1,90,6,8,false))
  for i,name in ipairs(names) do
    r.InsertTrackAtIndex(i-1,true)
    r.GetSetMediaTrackInfo_String(track(i-1),'P_NAME',name,true)
  end
  for i,file in ipairs({'Pulse.wav','Chords.wav'}) do
    local src=track(i-1)
    r.SetMediaTrackInfo_Value(src,'B_MAINSEND',0)
    local send=r.CreateTrackSend(src,track(2))
    assert(send==0)
    assert(r.SetTrackSendInfo_Value(src,0,send,'D_VOL',i/4))
    assert(r.SetTrackSendInfo_Value(src,0,send,'D_PAN',i-1.5))
    local item=assert(r.AddMediaItemToTrack(src))
    local take=assert(r.AddTakeToMediaItem(item))
    local pcm=assert(r.PCM_Source_CreateFromFile(dir..file))
    assert(r.SetMediaItemTake_Source(take,pcm))
    assert(r.SetMediaItemLength(item,12,false))
  end
  local color=r.ColorToNative(141,95,202)|0x1000000
  assert(r.AddRegionOrMarker(0,true,0,4,'Overture',1,color))
  assert(r.AddRegionOrMarker(0,true,4,7,'Waltz',2,color))
  assert(r.AddRegionOrMarker(0,true,7,12,'Return',3,color))
  assert(r.SetProjectMarker(2,false,2.2,0,'[OA 2] Glass strings'))
  r.UpdateArrange()
end
local function observe()
  log('CLOCK',r.GetAppVersion(),r.GetProjectTimeOffset(0,false),r.TimeMap_curFrameRate(0))
  assert(r.CountTempoTimeSigMarkers(0)==3)
  for i=0,2 do
    local ok,t,_,_,bpm,num,den,linear=r.GetTempoTimeSigMarker(0,i)
    assert(ok)
    log('TEMPO',t,bpm,num,den,linear)
  end
  assert(r.CountTracks(0)==3 and r.CountMediaItems(0)==2)
  assert(r.GetTrackNumSends(track(2),-1)==2)
  for i=0,2 do
    local tr=track(i)
    local ok,name=r.GetTrackName(tr)
    assert(ok and name==names[i+1] and r.GetTrackNumSends(tr,1)==0)
    log('TRACK',name,r.GetTrackGUID(tr),r.GetMediaTrackInfo_Value(tr,'B_MAINSEND'))
    if i<2 then
      assert(r.GetTrackNumSends(tr,0)==1 and r.GetTrackSendInfo_Value(tr,0,0,'P_DESTTRACK')==track(2))
      log('SEND',name,r.GetTrackSendInfo_Value(tr,0,0,'D_VOL'),r.GetTrackSendInfo_Value(tr,0,0,'D_PAN'))
      local item=assert(r.GetTrackMediaItem(tr,0))
      local take=assert(r.GetActiveTake(item))
      local source=r.GetMediaItemTake_Source(take)
      local _,guid=r.GetSetMediaItemTakeInfo_String(take,'GUID','',false)
      log('ITEM',name,guid,norm(r.GetMediaSourceFileName(source)):match('[^/]+$'),
          r.GetMediaItemInfo_Value(item,'D_POSITION'),r.GetMediaItemInfo_Value(item,'D_LENGTH'),
          r.GetMediaSourceSampleRate(source),r.GetMediaSourceNumChannels(source))
    end
  end
  for i=0,r.GetNumRegionsOrMarkers(0)-1 do
    local m=assert(r.GetRegionOrMarker(0,i,''))
    local function val(key) return r.GetRegionOrMarkerInfo_Value(0,m,key) end
    local _,name=r.GetSetRegionOrMarkerInfo_String(0,m,'P_NAME','',false)
    local _,guid=r.GetSetRegionOrMarkerInfo_String(0,m,'GUID','',false)
    log('MARK',name,guid,val('I_NUMBER'),val('B_ISREGION'),val('D_STARTPOS'),val('D_ENDPOS'),val('I_CUSTOMCOLOR'))
  end
end
local function play()
  local start=r.time_precise()
  local last,peak=-1,0
  local function tick()
    isolated()
    assert(r.time_precise()-start<20,'Transport timeout')
    if r.GetPlayState()&1==1 then
      local pos=r.GetPlayPositionEx(0)
      peak=math.max(peak,r.Track_GetPeakInfo(track(2),0))
      local index,reg=r.GetLastMarkerAndCurRegion(0,pos)
      if index>=0 and last~=index and reg>=0 then
        local function name(idx)
          local _,s=r.GetSetRegionOrMarkerInfo_String(0,r.GetRegionOrMarker(0,idx,''),'P_NAME','',false)
          return s
        end
        log('CROSS',name(index),pos,name(reg))
        last=index
      end
      if pos>=11.6 then
        log('PLAY',pos,peak)
        return finish()
      end
    end
    r.defer(function() run(tick) end)
  end
  r.SetEditCurPos(0,false,false)
  r.OnPlayButton()
  r.defer(function() run(tick) end)
end
r.defer(function() run(function()
  if input=='studio.rpp' then r.SetMediaTrackInfo_Value(master,'B_MUTE',1) end
  isolated()
  if input=='studio.rpp' then edit() end
  observe()
  if input=='reopened.rpp' then return play() end
  r.Main_SaveProjectEx(0,dir..(input=='studio.rpp' and 'native.rpp' or 'reopened.rpp'),8)
  finish()
end) end)
