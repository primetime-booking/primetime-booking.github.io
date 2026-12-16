import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const source = read('my-bookings.js');
const origin = 'https://primetime-booking.github.io';
const token = '11111111-2222-4333-8444-555555555555';
const path = origin + '/booking.html';
const section = source.slice(source.indexOf('function bookingManageUrl'),source.indexOf('function bookingMessagesUrl'));
const submit = {}, input = {}, message = {}, button = {}, events = {}, destinations = [];
const form = {querySelector:() => button, addEventListener:(key,handler) => { submit[key] = handler; }};
const env = {URL, location:{href:origin+'/my-bookings.html',assign:url=>destinations.push(url)},
  window:{addEventListener:(key,fn)=>{events[key]=fn;}},
  $:key=>({'#personalBookingForm':form,'#personalBookingUrl':input,'#personalBookingError':message})[key],
  showError:(_,text)=>{message.textContent=text;message.hidden=false;}};
input.focus = () => {};
vm.runInNewContext(section,env);
assert.equal(button.disabled,false);
for(const value of ['',token,'https://example.org/booking.html#token='+token,'javascript:alert(1)',
  'https://primetime-booking.github.io.example.org/booking.html#token='+token,
  'https://primetime-booking.github.io@example.org/booking.html#token='+token,
  path+'#token=none',path+'#token='+token+'&redirect=other',path+'?org=test#token='+token,
  path+'?token='+token+'#token='+token,path.replace('https:','http:')+'#token='+token]){
  input.value=value;
  submit.submit({preventDefault(){}});
  assert.equal(input.value,'');
  assert.equal(message.hidden,false);
  assert.equal(destinations.length,0);
}
for(const separator of ['?','#']){
  input.value=' '+path+separator+'token='+token+' ';
  submit.submit({preventDefault(){}});
  assert.equal(input.value,'');
  assert.equal(message.hidden,true);
  assert.equal(destinations.at(-1),path+'#token='+token);
}
assert.equal(destinations.length,2);
input.value='pending';
events.pagehide();
assert.equal(input.value,'');
assert.doesNotMatch(section,/localStorage|sessionStorage|postMessage|fetch\(|console\./);
assert.match(read('index.html'),/widget-bookings" href="my-bookings.html">Мои записи/);
assert.match(read('my-bookings.html'),/my-bookings\.js\?v=5/);
assert.match(read('sw.js'),/my-bookings\.js\?v=5/);
console.log('PASS personal link validation and routing');
