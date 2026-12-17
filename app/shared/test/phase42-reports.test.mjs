import assert from 'node:assert/strict';
import test from 'node:test';
import {buildReportDocument} from '../report-document.mjs';
import {buildReportPdf,closeReportRenderer} from '../pdf-report.mjs';

const jpeg='data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAkGBxISEhUQEhIVFRUVGBcYGBgYGBgYGBgYGBgYGBgYGBgYHiggGBolHRgYITEhJSkrLi4uFx8zODMtNygtLisBCgoKDg0OGhAQGy0lHyUtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLf/AABEIAQABAAMBIgACEQEDEQH/xAAbAAABBQEBAAAAAAAAAAAAAAAEAAIDBQYBB//EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AfwD/2Q==';
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2kAAAAASUVORK5CYII=';

function model(template){
  return {
    template,status:'internal-candidate',releaseClass:'internal-candidate',
    authorName:'编制人',reviewerName:'审核人',
    narrative:{monitor:'监测说明。',cause:'原因由员工填写。',measure:'复查。',client:'封闭门缝。',plan:'下月复测。'},
    snapshot:{
      customerName:'阶段4.2报告客户',type:'monthly',from:'2026-11-01',to:'2026-11-30',
      reportNo:'BG-202611-0099',reportRevision:1,formalCapture:12,flyLampTotal:12,validWorkorderCount:1,
      coverage:{assignedFacilityCount:2,checkedFacilityCount:2,validMonitoringRecordCount:2},
      comparison:{previous:null,yoyDisplay:'基期缺失'},
      rodent:{actualCount:0},
      issues:{trackedCount:1,improvedCount:0,rate:null,recurrence:{recurredIssueCount:0,recurrenceEventCount:0},details:[]},
      devices:[{code:'MY-0',type:'灭蝇灯',area:'成品区东侧物流通道及原料接收区',defenseLine:'passage',applicableTotal:3,total:{苍蝇:3}}],
    },
    blocks:[{tag:'execution'},{tag:'flying'},{tag:'devices'}],
    charts:[
      {id:'flying-yoy',section:'flying',type:'line',title:'飞虫捕获同比',unit:'只',labels:['11月'],series:[{name:'今年',values:[12]},{name:'去年',values:[null]}]},
      {id:'device-a',section:'devices',type:'line',title:'MY-0',unit:'只',labels:['11月'],series:[{name:'苍蝇',values:[3]}]},
    ],
    photos:[
      {id:'before',role:'before',issueNo:'WT-1',area:'成品区',date:'2026-11-02',note:'整改前',src:png},
      {id:'after',role:'after',issueNo:'WT-1',area:'成品区',date:'2026-11-20',note:'整改后',src:jpeg},
    ],
  };
}

test('phase 4.2 print template keeps selected devices and embeds jpeg',async()=>{
  const original=process.env.SIMAX_PDF_FONT;
  const brief=buildReportDocument(model('brief'));
  const full=buildReportDocument(model('full'));
  assert.match(brief,/虫害防制服务报告/);
  assert.match(brief,/counter\(pages\)/);
  assert.match(brief,/MY-0/);
  assert.doesNotMatch(brief,/data-chart-id="device-a"/);
  assert.match(full,/data-chart-id="device-a"/);
  assert.match(full,/data:image\/jpeg/);
  assert.match(full,/改善前后照片/);
  assert.match(full,/基期缺失/);
  assert.doesNotMatch(full,/\sarc\s/);
  const pdf=await buildReportPdf({html:full});
  assert.equal(process.env.SIMAX_PDF_FONT,original);
  assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  assert.equal(pdf.includes(Buffer.from(' arc ')),false);
  assert.ok(pdf.length>10000);
  await closeReportRenderer();
});
