import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const input = process.argv[2];
if (!input) throw new Error('Usage: node tools/apply-route-repair.mjs <repair.json>');
const repair = JSON.parse(await fs.readFile(input, 'utf8'));
let html = await fs.readFile(path.join(root, 'index.html'), 'utf8');
for (const [id, expected] of Object.entries(repair.target.embeddedPayloadSha256)) {
  const content = html.match(new RegExp('<script\\b[^>]*\\bid="' + id + '"[^>]*>([\\s\\S]*?)</script>'))?.[1];
  if (!content || createHash('sha256').update(content).digest('hex') !== expected) throw new Error('Payload mismatch: ' + id);
}
const engine = await fs.readFile(path.join(root, 'tools/route-repair.js'), 'utf8');
const encoded = gzipSync(JSON.stringify(repair), { level: 9 }).toString('base64');
const packet = '<script id="trip-route-repairs" type="application/octet-stream">' + encoded + '</script>\n';
const source = '<script id="route-repair-engine">\n' + engine + '\n</script>\n';
if (html.includes('id="trip-route-repairs"')) {
  html = html.replace(/<script id="trip-route-repairs"[^>]*>[\s\S]*?<\/script>\s*/, () => packet)
    .replace(/<script id="route-repair-engine">[\s\S]*?<\/script>\s*/, () => source);
} else {
  const position = html.indexOf('</script>', html.indexOf('<script id="trip-route-geometry"')) + 9;
  html = html.slice(0, position) + '\n' + packet + source + html.slice(position);
}
if (!html.includes('function loadRouteRepairs()')) {
  html = html.replace('let routeGeometry;', `let routeRepairs;
function loadRouteRepairs(){
  if(!routeRepairs){
    routeRepairs=(async()=>{
      const encoded=$("#trip-route-repairs").textContent.trim();
      const zipped=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      const stream=new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"));
      return createRouteRepair(await new Response(stream).json(),data.stops);
    })();
    routeRepairs.catch(()=>{routeRepairs=null;});
  }
  return routeRepairs;
}
let routeGeometry;`);
  const oldLookup = /    Promise\.all\(\[outgoingTrips\(code,monthKey\),loadRouteGeometry\(\)\]\)\.then\(\(\[result, geometry\]\)=>\{[\s\S]*?      tripSummary\.textContent=result\.destinations/;
  if (!oldLookup.test(html)) throw new Error('Route lookup integration point not found');
  html = html.replace(oldLookup, `    Promise.all([outgoingTrips(code,monthKey),loadRouteGeometry(),loadRouteRepairs().catch(()=>null)]).then(([result, geometry, repairs])=>{
      if(current!==sequence||key!==monthKey)return;
      const missing=result.rows.filter(row=>row.stop[0]!==code&&mappedStop(row.stop,monthKey)&&
        !(geometry[monthKey]?.[code+'-'+row.stop[0]]||geometry.common[code+'-'+row.stop[0]]));
      const resolved=repairs?repairs.resolveOrigin(monthKey,code,missing.map(row=>row.stop[0])):new Map();
      archive={...result,rows:result.rows.map(row=>{
        const pair=code+'-'+row.stop[0];
        const encoded=geometry[monthKey]?.[pair]||geometry.common[pair];
        const route=encoded?null:resolved.get(row.stop[0]);
        return {...row,shape:encoded?decodeRouteShape(encoded).map(([lat,lon])=>project(lat,lon)):[],
          route:route?{...route,segments:route.segments.map(segment=>({...segment,
            points:segment.points.map(([lat,lon])=>project(lat,lon))}))}:null};
      })};
      const routeCounts={direct:0,estimate:0,partial:0,missing:0};
      for(const row of archive.rows){
        if(row.stop[0]!==code&&mappedStop(row.stop,monthKey)&&!row.shape.length)
          routeCounts[row.route?.status||'missing']++;
      }
      $("#route-status").textContent=fmt.format(routeCounts.direct)+" direct candidates · "+
        fmt.format(routeCounts.estimate)+" estimates · "+fmt.format(routeCounts.partial)+
        " partial · "+fmt.format(routeCounts.missing)+" missing";
      tripSummary.textContent=result.destinations`);
  const oldDraw = /        for\(const \{stop,trips,shape\} of routes\.sort\(\(a,b\)=>b\.trips-a\.trips\)\)\{[\s\S]*?          ctx\.lineWidth=width;\s*ctx\.stroke\(\);\s*        \}/;
  if (!oldDraw.test(html)) throw new Error('Route drawing integration point not found');
  html = html.replace(oldDraw, `        for(const {stop,trips,shape,route} of routes.sort((a,b)=>b.trips-a.trips)){
          const width=high===low?3:1.5+4.5*(trips-low)/(high-low);
          const destination=position(project(stop[3],stop[4]));
          function trace(points,color,dash,outline=false){
            if(points.length<2)return;
            ctx.beginPath();ctx.moveTo(...points[0]);
            for(const point of points.slice(1))ctx.lineTo(...point);
            ctx.setLineDash(dash);
            if(outline){ctx.strokeStyle="#1e40af";ctx.lineWidth=width*1.5;ctx.stroke();}
            ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
          }
          if(shape.length){
            trace([anchor,...shape.map(position),destination],"#3b82f6",[],true);
          }else if(route){
            const color={direct:"#0f766e",estimate:"#b45309",partial:"#9333ea"}[route.status];
            let previous=anchor;
            for(const segment of route.segments){
              const points=segment.points.map(position);
              if(!points.length)continue;
              // Endpoint/transfer gaps stay schematic; bus legs never bridge them in solid ink.
              if(Math.hypot(previous[0]-points[0][0],previous[1]-points[0][1])>.5)
                trace([previous,points[0]],"#64748b",[2,5]);
              trace(points,segment.kind==="schematic_access"?"#64748b":color,
                segment.kind==="schematic_access"?[2,5]:route.status==="estimate"?[9,3]:route.status==="partial"?[3,3]:[]);
              previous=points[points.length-1];
            }
            if(Math.hypot(previous[0]-destination[0],previous[1]-destination[1])>.5)
              trace([previous,destination],"#64748b",[2,5]);
          }else{
            trace([anchor,destination],"#64748b",[2,5]);
          }
        }`);
  html = html.replace('</style>', `.route-key{display:flex;flex-wrap:wrap;gap:8px 16px;font-size:12px;color:#475569;margin:10px 0}
.route-key span{display:inline-flex;align-items:center;gap:5px}.route-key i{display:inline-block;width:22px;border-top:3px solid var(--route-color)}
.route-key .estimated i{border-top-style:dashed}.route-key .partial i,.route-key .missing i{border-top-style:dotted}
#route-status{font-size:12px;color:#475569;margin:6px 0}
</style>`);
  html = html.replace('      <p class="map-detail" id="map-detail">', `      <div class="route-key" aria-label="Route evidence legend">
        <span style="--route-color:#3b82f6"><i aria-hidden="true"></i>Existing path</span>
        <span style="--route-color:#0f766e"><i aria-hidden="true"></i>Direct candidate</span>
        <span class="estimated" style="--route-color:#b45309"><i aria-hidden="true"></i>Network estimate</span>
        <span class="partial" style="--route-color:#9333ea"><i aria-hidden="true"></i>Partial path</span>
        <span class="missing" style="--route-color:#64748b"><i aria-hidden="true"></i>Missing / schematic link</span>
      </div>
      <p class="map-detail">Archived service paths suggest possible routes; trip counts do not identify the service or transfers used.</p>
      <p class="map-detail" id="map-detail">`);
  html = html.replace('<p class="trip-summary" id="trip-summary" role="status"></p>', '<p class="trip-summary" id="trip-summary" role="status"></p>\n        <p id="route-status" role="status"></p>');
  html = html.replace('    destinations.hidden=true;\n', '    destinations.hidden=true;\n    $("#route-status").textContent="";\n');
  // Match CRLF documents too when clearing the previous selection's evidence totals.
  html = html.replace('    destinations.hidden=true;\r\n', '    destinations.hidden=true;\r\n    $("#route-status").textContent="";\r\n');
}
await fs.writeFile(path.join(root, 'index.html'), html);
console.log('Embedded repair payload and route engine; original geometry and trip payloads preserved.');
