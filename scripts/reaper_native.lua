-- Launched only in the private test instance created by check_reaper_native.py.
local r = reaper
local root = debug.getinfo(1,"S").source:match("^@(.+[\\/])[^\\/]+$")
local input = r.GetProjectName(0):lower()
local function path(name) return root..name end
local function normal(s) return s:lower():gsub("\\","/"):gsub("/$","") end
local function checkIsolation()
  local _, current = r.EnumProjects(-1)
  assert(not r.EnumProjects(1), "Expected a single project")
  assert(input=="studio.rpp" or input=="edited.rpp" or input=="reopened.rpp", "Unexpected project")
  assert(normal(current)==normal(path(input)), "Expected generated project")
  assert(normal(r.GetResourcePath())==normal(path("device")), "Expected private configuration")
end
-- Never quit a normal application window or work with the user's active project.
if not pcall(checkIsolation) then return end
local out = assert(io.open(path(input..".tsv"),"w"))
local function log(...)
  local row = {...}
  for i,v in ipairs(row) do
    row[i] = type(v)=="number" and string.format("%.14g",v) or tostring(v)
  end
  out:write(table.concat(row,"\t"),"\n")
  out:flush()
end
local function finish(ok, message)
  r.OnStopButton()
  log(ok and "DONE" or "ERROR",message or "")
  out:close()
  if ok then r.Main_OnCommand(40004,0) end -- File: Quit
end
local function run(callback)
  local ok, err = pcall(callback)
  if not ok then finish(false,err) end
end
local function attr(obj,key)
  local ok, s = r.GetSetRegionOrMarkerInfo_String(0,obj,key,"",false)
  assert(ok,key)
  return s
end
local function marker(i)
  local obj = assert(r.GetRegionOrMarker(0,i,""))
  return obj,attr(obj,"P_NAME")
end
local function observe(phase)
  local function get(m,key) return r.GetRegionOrMarkerInfo_Value(0,m,key) end
  local num,den,bpm = r.TimeMap_GetTimeSigAtTime(0,0)
  log("TEMPO",phase,bpm,num,den,r.Master_GetTempo())
  for i=0,r.GetNumRegionsOrMarkers(0)-1 do
    local m,name = marker(i)
    log("MARK",phase,get(m,"B_ISREGION"),get(m,"I_NUMBER"),get(m,"D_STARTPOS"),get(m,"D_ENDPOS"),
        name,attr(m,"GUID"),get(m,"I_CUSTOMCOLOR"),get(m,"I_LANENUMBER"))
  end
  if phase=="export" then
    assert(r.CountTracks(0)==0)
    return
  end
  assert(r.CountTracks(0)==1 and r.CountMediaItems(0)==1)
  local track = r.GetTrack(0,0)
  local item = r.GetMediaItem(0,0)
  local source = r.GetMediaItemTake_Source(r.GetActiveTake(item))
  local ok,name = r.GetTrackName(track)
  local file = normal(r.GetMediaSourceFileName(source))
  assert(ok and (file==normal(path("silence.wav")) or file==normal(path("Media/silence.wav"))))
  log("MEDIA",phase,name,r.GetTrackGUID(track),r.GetMediaItemInfo_Value(item,"D_POSITION"),
      r.GetMediaItemInfo_Value(item,"D_LENGTH"),r.GetMediaSourceSampleRate(source),r.GetMediaSourceNumChannels(source))
end
local function edit()
  observe("export")
  local m,name = marker(1)
  assert(name=="[OA 2] Glass strings")
  r.SetRegionOrMarkerInfo_Value(0,m,"D_STARTPOS",8.0)
  assert(r.DeleteProjectMarker(0,3,false))
  local color=r.ColorToNative(90,35,194)|0x1000000
  assert(r.AddRegionOrMarker(0,false,12.5,0,"Spot check",71,color))
  assert(r.AddRegionOrMarker(0,true,6,10,"Reference",1,color))
  r.SetEditCurPos(0,false,false)
  assert(r.InsertMedia(path("silence.wav"),1)>0)
  r.GetSetMediaTrackInfo_String(r.GetTrack(0,0),"P_NAME","Clock check",true)
  observe("native")
  r.Main_SaveProjectEx(0,path("native.rpp"),8)
end
local function playback()
  local second,expected = marker(2)
  assert(expected=="[OA 2] Glass strings")
  local target = r.GetRegionOrMarkerInfo_Value(0,second,"D_STARTPOS")
  local start = r.time_precise()
  local first, before, after, lastIndex
  local count = 0
  local function tick()
    assert(r.time_precise()-start < 220, "Timeout waiting for transport")
    if r.GetPlayState()&1==1 then
      local position = r.GetPlayPositionEx(0)
      if position >= 0 then
        first=first or position
        local idx,reg = r.GetLastMarkerAndCurRegion(0,position)
        if idx >= 0 and idx ~= lastIndex then
          local m,name = marker(idx)
          local active = reg >= 0 and attr(r.GetRegionOrMarker(0,reg,""),"P_NAME") or "-"
          log("CROSS",name,r.GetRegionOrMarkerInfo_Value(0,m,"D_STARTPOS"),position,active)
          lastIndex = idx
          count=count+1
        end
        if position < target then before=position else after=after or position end
        if position >= 182.72 then
          assert(count==33 and before and after and first < before,"Incomplete marker traversal")
          log("PLAY",target,first,before,after,position)
          return finish(true)
        end
      end
    end
    r.defer(function() run(tick) end)
  end
  r.SetEditCurPos(0,false,false)
  r.OnPlayButton()
  r.defer(function() run(tick) end)
end
r.defer(function() run(function()
  local ok,mode=r.GetAudioDeviceInfo("MODE")
  local _,rate=r.GetAudioDeviceInfo("SRATE")
  log("REAPER",r.GetAppVersion(),mode,rate)
  assert(ok and mode=="Dummy Audio","Expected Dummy Audio")
  if input=="studio.rpp" then
    edit()
  elseif input=="edited.rpp" then
    observe("edited")
    r.Main_SaveProjectEx(0,path("reopened.rpp"),8)
  else
    observe("reopened")
    return playback()
  end
  finish(true)
end) end)
