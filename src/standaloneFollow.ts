import '@fontsource-variable/inter';
import {openFollow} from './studio/followPanel';
import {createShow,fixture} from './studio/presets';

const s=createShow('blank');
s.name='Independent tracking';
s.venue={width:18,height:10,depth:10};
s.fixtures=Array.from({length:12},(_,i)=>fixture('moving_head','truss',((i%6)+.5)/6,.12,i<6?.94:.06,{
  name:(i<6?'Rear':'Front')+' spot '+(i%6+1),id:'spot-'+(i+1)
}));
openFollow(s);
