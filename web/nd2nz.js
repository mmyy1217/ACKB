// Model a 3510 FP16 transfer in byte addresses. Each frame covers one row fragment.
function mountNd2nz(root) {
  const fields = [
    ['matrix_num', '矩阵数', 4, 0, 8], ['n_value', '每张行数', 16, 1, 32],
    ['d_value', '每行有效列数', 32, 1, 64], ['src', 'GM 起点 · B', 0, 0, 65535],
    ['dst', 'L1 起点 · B', 0, 0, 524256], ['src_d_value', 'GM 行距 · B', 64, 0, 65535],
    ['src_nd_matrix_stride', 'GM 张距 · B', 1024, 0, 65535],
    ['dst_nz_n_stride', 'L1 行距 · 32 B', 1, 1, 16384],
    ['dst_nz_c0_stride', 'L1 列组距 · 32 B', 16, 1, 16384],
    ['dst_nz_matrix_stride', 'L1 张距 · 32 B', 32, 0, 65535]
  ];
  const cacheModes = ['NORMAL_FIRST_VICTIM', 'NORMAL_LAST_VICTIM', 'NORMAL_PERSISTENT', 'NOTALLOC_KEEP'];
  root.innerHTML = `<h3>一张矩阵，怎样从 ND 排成 NZ？</h3><p class="nd-intro" data-intro></p>
    <label>示例 <select data-preset><option>四张连续</option><option>单张</option><option>四张间隔存放</option><option>23 列尾部补零</option><option>SmallC0 · 3 列</option></select></label>
    <p class="nd-guide">左右两侧都从左到右、再换行读。点“下一步”，跟着同名色块看它在 L1 的位置。图中省略地址间隙。</p><div class="nd-board"></div><p data-status></p><div class="nd-controls"><button data-play>播放</button><button data-prev>上一步</button><button data-next>下一步</button><input data-seek type="range" aria-label="搬运进度"><output data-count></output></div>
    <details><summary>查看字节地址与补零</summary><div class="nd-views"></div></details><details><summary>调整参数 · FP16 / dav-3510</summary><div class="nd-fields">${fields.map(([key,label,val,min,max])=>`<label>${label}<code>${key}</code><input name="${key}" type="number" value="${val}" min="${min}" max="${max}" step="1"></label>`).join('')}
    <label>L2 读策略<code>l2_cache_mode</code><select name="cache">${cacheModes.map(v=>`<option>${v}</option>`).join('')}</select></label>
    <label>列组模式<code>enable_small_c0</code><select name="small"><option value="0">标准 · 16 列</option><option value="1">SmallC0 · 4 列</option></select></label></div></details>
    <details><summary>查看对应的 Ascend C 代码</summary><pre><code data-call></code></pre></details><a href="https://asc.gitcode.com/api/SIMD-API/c_api/cube_datamove/cube_compute_load/asc_copy_gm2l1_nd2nz_arch_3510.html">3510 搬运接口说明</a>`;
  const q = s => root.querySelector(s);
  const input = key => q(`[name="${key}"]`);
  let frames = [], index = 0, timer, values;
  function stop() { clearInterval(timer); timer = null; q('[data-play]').textContent = '播放'; }
  function display() {
    const frame = frames[index];
    q('[data-count]').textContent = frames.length ? `${index+1} / ${frames.length}` : '0 / 0';
    q('[data-seek]').value = index;
    q('[data-prev]').disabled = !index;
    q('[data-next]').disabled = index+1 >= frames.length;
    if (!frame) return;
    const {b,r,g,src,dst,width,valid} = frame;
    const groups = Math.ceil(values.d_value / width);
    const name = group => String.fromCharCode(65 + group);
    const matrix = frames.filter(f => f.b === b);
    const ordered = [...matrix].sort((a,b) => a.dst-b.dst);
    const panel = (title, subtitle, parts, output) => {
      const cells = parts.map(f => {
        const active = f === frame;
        const pending = output && (f.r*groups + f.g > r*groups + g);
        const address = output ? f.dst : f.src;
        return `<span class="nd-chip nd-group-${f.g} ${active?'current':''} ${pending?'pending':''}" title="行 ${f.r} · 列 ${f.g*width}–${f.g*width+f.valid-1} · +${address} B">${name(f.g)}${f.r}</span>`;
      }).join('');
      return `<section><strong>${title}</strong><small>${subtitle}</small><div class="nd-matrix" style="--cols:${groups}">${cells}</div></section>`;
    };
    q('[data-intro]').textContent = `把每行按 ${width} 个 FP16 分组。A0 表示第 0 行的第一组，${groups>1?'B0 是同一行的第二组。':'A1 是下一行的第一组。'}`;
    q('.nd-board').innerHTML = panel('GM · 输入','按矩阵的行读',matrix,false)
      + panel('L1 · 输出','按写入地址排列 ↦',ordered,true);
    q('[data-status]').textContent = `第 ${b+1}/${values.matrix_num} 张 · 搬 ${name(g)}${r}（行 ${r}，列 ${g*width}–${g*width+valid-1}）。GM +${src} B → L1 +${dst} B${valid<width ? '，余下 '+(width-valid)+' 个位置补 0' : ''}。`;
    // A sliding address window keeps large strides visible without allocating their gaps.
    const memory = (name, address, source) => {
      const start = Math.max(0, Math.floor(address/32)*32-32);
      const visited = new Uint8Array(128);
      for (let i=0; i<index; i++) {
        const previous = frames[i];
        const at = (source ? previous.src : previous.dst) - start;
        const end = at + 2*(source ? previous.valid : previous.width);
        if (end>0 && at<128) visited.fill(1, Math.max(0,at), Math.min(128,end));
      }
      let rows = '';
      for (let line=start; line<start+128; line+=32) {
        let cells = '';
        for(let byte=line;byte<line+32;byte++) {
          const offset=byte-address, active=offset>=0 && offset<2*(source?valid:width);
          const zero=active && offset>=2*valid;
          cells+=`<i class="${active?(zero?'nd-zero':'nd-hit'):(visited[byte-start]?'nd-done':'')}" title="+${byte} B${active?(zero?' · 补零':' · 列 '+(g*width+Math.floor(offset/2))):''}"></i>`;
        }
        rows+=`<div class="nd-line"><small>+${line}</small>${cells}</div>`;
      }
      return `<section><strong>${name}</strong><small>每格 1 B · 每行 32 B</small>${rows}</section>`;
    };
    q('.nd-views').innerHTML=memory('GM · ND',src,true)+memory('L1 · NZ',dst,false);
  }
  function rebuild() {
    stop(); index=0; frames=[];
    values=Object.fromEntries(fields.map(([k])=>[k,input(k).valueAsNumber]));
    const v=values, small=input('small').value==='1', width=small?4:16;
    const fieldError=fields.find(([k])=>!Number.isInteger(v[k]) || !input(k).validity.valid);
    let error=fieldError ? `请检查 ${fieldError[0]}（演示范围 ${fieldError[3]}～${fieldError[4]}）。` : '';
    if (!error && v.dst%32) error='L1 起点须对齐到 32 B。';
    if (!error && small && v.d_value>4) error='SmallC0 仅适用于 1～4 列。';
    input('dst_nz_n_stride').disabled=small; input('dst_nz_c0_stride').disabled=small;
    const used=new Set();
    for(let b=0;!error && b<v.matrix_num;b++) for(let r=0;!error && r<v.n_value;r++) for(let g=0;!error && g*width<v.d_value;g++) {
      const src=v.src+b*v.src_nd_matrix_stride+r*v.src_d_value+2*g*width;
      const dst=v.dst+b*v.dst_nz_matrix_stride*32+(small?r*8:32*(r*v.dst_nz_n_stride+g*v.dst_nz_c0_stride));
      for(let addr=dst;addr<dst+2*width;addr+=2) {
        if(used.has(addr)) error='L1 写入区域重叠，无法确定写入结果。请调整目的步长。';
        if(addr>=524288) error='写入超出 L1 的 512 KiB 容量。';
        used.add(addr);
      }
      frames.push({b,r,g,src,dst,width,valid:Math.min(width,v.d_value-g*width)});
    }
    if(error) frames=[];
    q('[data-call]').textContent=fieldError?'':`asc_set_gm2l1_nz_para(${v.matrix_num}, ${v.dst_nz_n_stride}, ${v.dst_nz_c0_stride}, ${v.dst_nz_matrix_stride});\nasc_copy_gm2l1_nd2nz(\n    (__cbuf__ half *)(l1_bytes + ${v.dst}), (__gm__ half *)(gm_bytes + ${v.src}),\n    ${v.src_d_value}, asc_load_l2_cache_mode::${input('cache').value},\n    ${v.n_value}, ${v.d_value}, ${v.src_nd_matrix_stride}, ${small});`;
    q('.nd-board').innerHTML=''; q('[data-intro]').textContent='';
    q('.nd-views').innerHTML=''; q('[data-status]').textContent=error || '矩阵数为 0，本次搬运为空操作。';
    q('[data-play]').disabled=q('[data-seek]').disabled=!frames.length;
    q('[data-seek]').min=0; q('[data-seek]').max=Math.max(0,frames.length-1);
    display();
  }
  q('[data-preset]').onchange=e=>{
    fields.forEach(([k,,val])=>input(k).value=val);
    const preset=e.target.selectedIndex;
    input('small').value=preset===4?'1':'0';
    if(preset===1) { input('matrix_num').value=1; input('src_nd_matrix_stride').value=input('dst_nz_matrix_stride').value=0; }
    if(preset===2) input('src_nd_matrix_stride').value=1152;
    if(preset===3 || preset===4) input('d_value').value=preset===3?23:3;
    rebuild();
  };
  q('.nd-fields').oninput=rebuild;
  q('[data-prev]').onclick=()=>{stop();index--;display();};
  q('[data-next]').onclick=()=>{stop();index++;display();};
  q('[data-seek]').oninput=e=>{stop();index=Number(e.target.value);display();};
  q('[data-play]').onclick=()=>{
    if(timer) return stop();
    if(index===frames.length-1) index=0;
    display(); q('[data-play]').textContent='暂停';
    timer=setInterval(()=>{
      if(!root.isConnected || index===frames.length-1) return stop();
      index++; display();
    },350);
  };
  rebuild();
}
