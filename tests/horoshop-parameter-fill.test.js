import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRegistry } from '../src/modules/search/horoshop/parameter-registry.domain.js';
import { auditStandard, canonical, equivalent, setStandard } from '../src/modules/search/horoshop/parameter-standards.js';
import { describeClaim, reportFor, fillSchemas } from '../src/modules/search/horoshop/parameter-fill.domain.js';
import { describeParameters, validateChanges, parameterPayload } from '../src/modules/search/horoshop/parameters.domain.js';

const template = 'Монітори';
const key = 'characteristics.refreshRate';
const categoryId = '11';
const base = { key, label: 'Частота', type: 'select', scope: 'variant', dictionary: 'Частоти', template };
const sample = ['60 Гц','120 Гц','144 Гц'];
function fixture(options = sample) {
  const registry = buildRegistry([{categoryId,key,values:sample}], {
    bindings: [{categoryId,template}], fields: [base],
    dictionaries: [{name:base.dictionary, options:options.map(label=>({label}))}]
  }, 1);
  const field = {...base, mapped:true, editable:true, options, value:''};
  const row = {template, categoryId, fields:[field]};
  const answer = {key,values:['175Hz'],sources:['https://example.org/monitor'],confidence:'high',evidence:'Підтверджено модель'};
  return {registry,field,row,answer};
}

test('unit spelling and whitespace converge without discarding qualifiers or changing magnitude', () => {
  const {registry,field}=fixture();
  const data = registry.lookup(categoryId,key);
  for(const value of ['120Гц','120  ГЦ','120Hz','120 hz']) assert.equal(canonical(value,field,data),'120 Гц');
  assert.equal(canonical('175 HZ',field,data),'175 Гц');
  for(const value of ['175 Гц (OC)','175 мГц','175 Вт','120 Гц;175 Гц']) assert.equal(canonical(value,field,data),null);
  assert.equal(equivalent('15 x 18 mm'),equivalent('15×18 мм'));
  assert.notEqual(equivalent('175 Гц (OC)'),equivalent('175 Гц'));
});

test('ambiguous styles require a pinned sample or approved alias and do not merge existing labels', () => {
  const {registry,field}=fixture([...sample,'120ГЦ']);
  const data=registry.lookup(categoryId,key);
  data.values.add('120ГЦ');
  assert.equal(canonical('175Hz',field,data),null);
  assert.deepEqual(auditStandard(registry,template,key).duplicates,[['120 Гц','120ГЦ']]);
  assert.throws(()=>setStandard(registry,{key,template,sample:'1 Гц',aliases:[]}));
  setStandard(registry,{key,template,sample:'60 Гц',aliases:[{from:'120 Hertz',to:'120 Гц'}]});
  const rule = registry.settings.standards[0];
  assert.equal(canonical('120 Hertz',field,data,rule),'120 Гц');
  assert.equal(canonical('175Hz',field,data,rule),'175 Гц');
  assert.equal(data.dictionary.options.length,4);
});

test('empty common and variant fields are claimed and supported values extend the dictionary exactly once', () => {
  const {registry,field,row,answer}=fixture();
  row.fields.push({...field,key:'color',value:'Blue'}, {...field,key:'common',scope:'common'});
  assert.deepEqual(describeClaim(row,registry).map(f=>f.key),[key,'common']);
  const first=reportFor(row,registry,[answer],[key]);
  assert.equal(first.skippedExisting,0);
  assert.deepEqual(first.fields[0].created,['175 Гц']);
  const next=reportFor(row,registry,[{...answer,values:['175  ГЦ']}],[key]);
  assert.deepEqual(next.fields[0].created,[]);
  assert.equal(next.fields[0].value,'175 Гц');
  assert.equal(registry.settings.dictionaries[0].options.length,4);
  assert.throws(()=>reportFor(row,registry,[{...answer,key:'color'}],[key]));
  assert.throws(()=>reportFor(row,registry,[answer,answer],[key]));
});

test('an explicit claim includes existing values only in scope, never colour', () => {
  const {registry,field,row,answer}=fixture();
  field.value='120 Гц';
  row.fields.push({...field,key:'characteristics.volume',value:'10 л'}, {...field,key:'characteristics.colour'},
    {...field,key:'top.shade',label:'Колір'});
  assert.deepEqual(describeClaim(row,registry),[]);
  assert.deepEqual(describeClaim(row,registry,[key]).map(f=>f.currentValue),['120 Гц']);
  assert.deepEqual(describeClaim(row,registry,true).map(f=>f.key),[key,'characteristics.volume']);
  assert.equal(reportFor(row,registry,[answer],[key]).skippedExisting,2);
  const result=reportFor(row,registry,[answer],[key],[key]);
  assert.equal(result.skippedExisting,1);
  assert.equal(result.fields[0].value,'175 Гц');
  assert.equal(result.fields[0].currentValue,'120 Гц');
  assert.equal(reportFor(row,registry,[{...answer,values:['120Hz']}],[key],[key]).fields.length,0);
});

test('unmapped aliases, common fields and a template-only empty multi list can all reach import', () => {
  const {registry,answer}=fixture([]);
  const raw = { color:'Black', price:12, newAlias:'', characteristics:{
    surface:{value:'',is_modification:false}, feature:{title:'Колір',value:'Сірий'}, title:'', locked:false } };
  const fields=describeParameters(raw,[],registry,categoryId);
  const row={productId:'a',modificationId:null,sku:'SKU',fields,categoryId,template};
  const keys=describeClaim(row,registry).map(f=>f.key);
  assert.deepEqual(new Set(keys),new Set([key,'top.newAlias','characteristics.surface']));
  const results=reportFor(row,registry,keys.map(k=>({...answer,key:k,values:k===key?['175Hz']:['Матова']})),keys);
  assert.ok(results.fields.every(f=>f.accepted));
  const changes=results.fields.map(f=>({productId:'a',modificationId:null,sku:'SKU',key:f.key,before:'',value:f.value}));
  const refreshed={...row,fields:describeParameters(raw,[],registry,categoryId)};
  assert.deepEqual(parameterPayload(validateChanges([refreshed],changes)),
    [{article:'SKU',newAlias:'Матова',characteristics:{surface:'Матова',refreshRate:'175 Гц'}}]);
  assert.throws(()=>validateChanges([row],[{...changes[0],key:'characteristics.feature'}]),{code:'PARAMETERS_FIELD'});
  assert.throws(()=>parameterPayload([{sku:'SKU',key:'color',value:'Black'}]),{code:'PARAMETERS_FIELD'});
});

test('colour is excluded from automatic work even for old claims and bound dictionaries', () => {
  const {registry,field,row,answer}=fixture();
  row.fields=[{...field,key:'color',type:'color',options:['White','Black']},
    {...field,key:'top.shade',label:'Колір'}];
  assert.deepEqual(describeClaim(row,registry),[]);
  assert.deepEqual(reportFor(row,registry,[{...answer,key:'color',values:['White']}],['color']),
    {status:'unchanged',fields:[],skippedExisting:0});
});

test('unresolved claims stay in the report and never mutate protected dictionaries', () => {
  const {registry,row,answer}=fixture();
  registry.settings.dictionaries[0].locked=true;
  for(const [patch,issue] of [[{},'protected'],[{values:[]},'missing'],[{issue:'conflict'},'conflict'],
    [{values:['60;120']},'format'],[{sources:[]},'unconfirmed'],[{confidence:'low'},'unconfirmed']]) {
    const result=reportFor(row,registry,[{...answer,...patch}],[key]);
    assert.equal(result.status,'missing');
    assert.equal(result.fields[0].issue,issue);
    assert.equal(result.fields[0].accepted,false);
  }
  assert.equal(registry.settings.dictionaries[0].options.length,3);
  assert.equal(fillSchemas.submit.shape.answers.safeParse([{...answer,sources:['javascript:alert(1)']}]).success,false);
  assert.equal(fillSchemas.start.shape.workerLimit.safeParse(11).success,false);
});
