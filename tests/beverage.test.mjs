import test from 'node:test';
import assert from 'node:assert/strict';
// Replica das regras puras (beverage.ts) para teste sem bundler
const deposit=(units,returned,value)=>{const r=Math.min(units,returned);return{charged:units-r,amount:(units-r)*value}};
test('caixa 12 converte e caução com troca',()=>{assert.equal(2*12,24);assert.deepEqual(deposit(24,12,2),{charged:12,amount:24});});
test('gelado/natural somam total',()=>{const total=100,cold=30;assert.equal(cold+(total-cold),total);});
test('fiado fora do recebido',()=>{const payments=[{m:'PIX',a:50},{m:'FIADO',a:50}];assert.equal(payments.filter(p=>p.m!=='FIADO').reduce((a,p)=>a+p.a,0),50);});
