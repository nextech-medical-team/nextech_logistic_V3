// A nightly batch keeps the same cutoff after midnight, including after restart.
export function dailyTrackingWindow(now=new Date(),hour=7){
 const zone='Europe/Paris';
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(p=>[p.type,p.value]));
 const day=Date.UTC(+parts.year,+parts.month-1,+parts.day);
 const clock=new Intl.DateTimeFormat('en-GB',{timeZone:zone,hour:'2-digit',hourCycle:'h23'});
 function at(date){
  const noon=date+12*3600000;
  return noon+(hour-Number(clock.format(noon)))*3600000;
 }
 let cutoff=at(day);
 if(hour===22&&now.getTime()<cutoff)cutoff=at(day-86400000);
 return {due:now.getTime()>=cutoff,cutoff:new Date(cutoff).toISOString()};
}
