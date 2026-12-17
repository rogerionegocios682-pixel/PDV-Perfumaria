// Impressora térmica 58mm ESC/POS: Bluetooth (Web Bluetooth/BLE), USB (WebUSB) e navegador/rede.
export type PrinterConnection='BLUETOOTH'|'USB'|'NAVEGADOR'|'REDE'|'AIRPRINT'|'COMPARTILHAR';
export interface PrinterConfig{connection?:PrinterConnection;paperMm?:58|80;autoPrint?:boolean;networkHost?:string;networkPort?:number}
const enc=new TextEncoder();
export function escposText(lines:string[],paperMm=58){const cols=paperMm===58?32:48;const clean=lines.map(l=>l.normalize('NFD').replace(/[\u0300-\u036f]/g,'').slice(0,cols));const body=clean.join('\n')+'\n\n\n';return new Uint8Array([0x1b,0x40,...enc.encode(body),0x1d,0x56,0x00]);}
export function testLines(store='PDV Gestao'){return [store.toUpperCase(),'TESTE DE IMPRESSAO','Termica 58mm ESC/POS','Largura util 48mm - 203dpi','--------------------------------',new Date().toLocaleString('pt-BR'),'Se leu isto, esta pronta!'];}
export function saleLines(sale:any,settings:any){const m=(v:number)=>`R$ ${Number(v||0).toFixed(2).replace('.',',')}`;return [String(settings.storeName||'LOJA').toUpperCase(),settings.address||'',`CNPJ ${settings.cnpj||''}`,`Venda #${sale.saleNumber}`,new Date(sale.date).toLocaleString('pt-BR'),'--------------------------------',...sale.items.flatMap((i:any)=>[i.productName,`${i.quantity} x ${m(i.unitPrice)} = ${m(i.total)}`]),'--------------------------------',`TOTAL ${m(sale.total)}`,...(sale.payments||[]).map((p:any)=>`${p.method}: ${m(p.amount)}`),settings.receiptFooterMessage||'Obrigado!'];}
async function writeChunks(write:(b:Uint8Array)=>Promise<void>,data:Uint8Array){for(let i=0;i<data.length;i+=180)await write(data.slice(i,i+180));}
export async function printBluetooth(data:Uint8Array){
 const nav:any=navigator; if(!nav.bluetooth)throw new Error('Web Bluetooth não suportado neste navegador. Use Chrome/Edge no Android ou computador, com HTTPS. iPhone/Safari não suporta.');
 // Serviços comuns de impressoras térmicas BLE ESC/POS
 const services=['000018f0-0000-1000-8000-00805f9b34fb','0000ff00-0000-1000-8000-00805f9b34fb','e7810a71-73ae-499d-8c15-faa9aef0c3f2','49535343-fe7d-4ae5-8fa9-9fafd205e455'];
 const device=await nav.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:services});
 const server=await device.gatt.connect();
 for(const s of services){try{const svc=await server.getPrimaryService(s);const chars=await svc.getCharacteristics();const ch=chars.find((c:any)=>c.properties.write||c.properties.writeWithoutResponse);if(ch){await writeChunks(async b=>{if(ch.properties.writeWithoutResponse)await ch.writeValueWithoutResponse(b);else await ch.writeValue(b);},data);return device.name||'Bluetooth';}}catch{}}
 throw new Error('Impressora Bluetooth clássica (SPP) não fala BLE/Web Bluetooth. Pareie no Android e use app ponte ESC/POS, ou use USB/navegador.');
}
export async function printUsb(data:Uint8Array){
 const nav:any=navigator; if(!nav.usb)throw new Error('WebUSB não suportado. Use Chrome/Edge no computador/Android.');
 const device=await nav.usb.requestDevice({filters:[]});await device.open();if(!device.configuration)await device.selectConfiguration(1);
 for(const iface of device.configuration.interfaces){try{await device.claimInterface(iface.interfaceNumber);const ep=iface.alternate.endpoints.find((e:any)=>e.direction==='out');if(ep){await writeChunks(async b=>{await device.transferOut(ep.endpointNumber,b);},data);return device.productName||'USB';}}catch{}}
 throw new Error('Nenhuma interface USB de impressão encontrada.');
}
export async function printConfigured(data:Uint8Array,cfg:PrinterConfig={}){
 if(cfg.connection==='AIRPRINT'||cfg.connection==='NAVEGADOR')return printAirPrint();
 if(cfg.connection==='COMPARTILHAR')throw new Error('Use o botão Compartilhar do cupom para enviar PDF/texto/ESC-POS ao app ponte.');
 if(isIOS()&&(cfg.connection==='BLUETOOTH'||cfg.connection==='USB'))throw new Error('iPhone/iOS não permite Web Bluetooth/WebUSB no Safari. Use AirPrint ou Compartilhar para app ponte; o cupom pode ficar na fila.');
 if(cfg.connection==='BLUETOOTH')return printBluetooth(data);
 if(cfg.connection==='USB')return printUsb(data);
 if(cfg.connection==='REDE')throw new Error('Impressora de rede: navegador não abre socket TCP direto. Instale a impressora no sistema e use Navegador, ou ponte local na porta 9100.');
 window.print();return 'Navegador';
}
export const isIOS=()=>/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
export const printerSupport=()=>({ios:isIOS(),bluetooth:!!(navigator as any).bluetooth&&!isIOS(),usb:!!(navigator as any).usb&&!isIOS(),secure:window.isSecureContext,share:!!(navigator as any).share,shareFiles:!!(navigator as any).canShare,airprint:true});
export interface PrintJob{id:string;createdAt:string;title:string;lines:string[];paperMm:58|80;status:'PENDENTE'|'ENVIADO'}
const QUEUE='pdv-print-queue-v1';
export const printQueue=():PrintJob[]=>{try{return JSON.parse(localStorage.getItem(QUEUE)||'[]')}catch{return[]}};
const saveQueue=(q:PrintJob[])=>localStorage.setItem(QUEUE,JSON.stringify(q.slice(-50)));
export function enqueuePrint(title:string,lines:string[],paperMm:58|80=58){const job:PrintJob={id:Date.now().toString(36)+Math.random().toString(36).slice(2,7),createdAt:new Date().toISOString(),title,lines,paperMm,status:'PENDENTE'};saveQueue([...printQueue(),job]);return job}
export function removePrintJob(id:string){saveQueue(printQueue().filter(j=>j.id!==id))}
export function clearPrintQueue(){localStorage.removeItem(QUEUE)}
export function markPrintJobSent(id:string){saveQueue(printQueue().map(j=>j.id===id?{...j,status:'ENVIADO'}:j))}
export const receiptText=(lines:string[])=>lines.join('\n');
export async function shareReceipt(title:string,lines:string[],paperMm:58|80=58,pdf?:Blob){
 const text=receiptText(lines);const esc=new File([escposText(lines,paperMm) as BlobPart],`${title}.escpos`,{type:'application/octet-stream'});
 const txt=new File([text],`${title}.txt`,{type:'text/plain'});const files=pdf?[new File([pdf],`${title}.pdf`,{type:'application/pdf'}),txt,esc]:[txt,esc];
 const nav:any=navigator;
 if(nav.share&&(!nav.canShare||nav.canShare({files}))){await nav.share({title,text,files});return 'Compartilhado';}
 if(nav.share){await nav.share({title,text});return 'Compartilhado (texto)';}
 const blob=pdf||txt;const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=(blob as File).name||`${title}.txt`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);return 'Arquivo baixado';
}
export function printAirPrint(){window.print();return 'AirPrint / navegador'}
