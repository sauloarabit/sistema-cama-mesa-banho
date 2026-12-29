// ===== ESTADO INICIAL / ARMAZENAMENTO + SUPABASE =====
const STORAGE_KEY = 'enxoval_gestao_v1';
const AUTO_BACKUP_KEY = 'enxoval_gestao_auto_backup_v1';
const UI_PREFS_KEY = 'enxoval_gestao_ui_v1';

const SUPABASE_URL = 'https://avbsvrxihsvashncyvqk.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF2YnN2cnhpaHN2YXNobmN5dnFrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTg1NDkwMzMsImV4cCI6MjExNDEyNTAzM30.3W2L58Gvquq8i1sCHd4Mnh10rPNOC-1NsjI6Pccxtd4';
const SUPABASE_TABLE = 'enxoval_estados';
const LOJA_ID = 'loja_principal';

let arquivoBackupHandle = null;
let carrinho = [];
let ultimoAtualizadoEm = null;
let syncEmAndamento = false;

let uiPrefs = (() => {
  try {
    return JSON.parse(localStorage.getItem(UI_PREFS_KEY)) || {};
  } catch {
    return {};
  }
})();

let ocultarRecebidosNaTela = Boolean(uiPrefs.ocultarRecebidosNaTela);
let mesSelecionadoBalanco = uiPrefs.mesSelecionadoBalanco || '';

function mesAtualChave(dataIso = null) {
  const base = dataIso ? new Date(`${dataIso}T12:00:00`) : new Date();
  const ano = base.getFullYear();
  const mes = String(base.getMonth() + 1).padStart(2, '0');
  return `${ano}-${mes}`;
}

function estadoVazio() {
  return {
    clientes: [],
    produtos: [],
    vendas: [],
    historicoMensal: [],
    ultimoMesReferencia: mesAtualChave(),
    ocultadosVendaIds: []
  };
}

function normalizarEstado(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.clientes) || !Array.isArray(raw.produtos) || !Array.isArray(raw.vendas)) {
    return null;
  }
  return {
    clientes: raw.clientes,
    produtos: raw.produtos,
    vendas: raw.vendas,
    historicoMensal: Array.isArray(raw.historicoMensal) ? raw.historicoMensal : [],
    ultimoMesReferencia: typeof raw.ultimoMesReferencia === 'string' && raw.ultimoMesReferencia
      ? raw.ultimoMesReferencia
      : mesAtualChave(),
    ocultadosVendaIds: Array.isArray(raw.ocultadosVendaIds) ? raw.ocultadosVendaIds : []
  };
}

function supabaseConfigurado() {
  return (
    typeof SUPABASE_URL === 'string' &&
    SUPABASE_URL.startsWith('https://') &&
    typeof SUPABASE_ANON_KEY === 'string' &&
    SUPABASE_ANON_KEY.length > 30
  );
}

function carregarEstadoComRecuperacao() {
  let principal = null;
  let espelho = null;

  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
    principal = normalizarEstado(parsed?.dados ?? parsed);
    if (parsed?.atualizadoEm) ultimoAtualizadoEm = parsed.atualizadoEm;
  } catch {
    principal = null;
  }

  try {
    const parsedBackup = JSON.parse(localStorage.getItem(AUTO_BACKUP_KEY));
    espelho = normalizarEstado(parsedBackup?.dados);
    if (!ultimoAtualizadoEm && parsedBackup?.atualizadoEm) {
      ultimoAtualizadoEm = parsedBackup.atualizadoEm;
    }
  } catch {
    espelho = null;
  }

  if (principal) return principal;
  if (espelho) return espelho;
  return estadoVazio();
}

let dados = carregarEstadoComRecuperacao();

function salvarPrefsUI() {
  try {
    localStorage.setItem(UI_PREFS_KEY, JSON.stringify({
      ocultarRecebidosNaTela,
      mesSelecionadoBalanco
    }));
  } catch {
    // ignora falha de storage
  }
}

function atualizarStatusBackup(texto, erro = false) {
  const el = document.getElementById('backup-status');
  if (!el) return;
  el.textContent = texto;
  el.style.color = erro ? '#fca5a5' : 'var(--success)';
  el.style.background = erro ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.12)';
  el.style.borderColor = erro ? 'rgba(239, 68, 68, 0.35)' : 'rgba(16, 185, 129, 0.35)';
}

async function gravarBackupArquivoVinculado(payload) {
  if (!arquivoBackupHandle) return;
  try {
    const writable = await arquivoBackupHandle.createWritable();
    await writable.write(JSON.stringify(payload, null, 2));
    await writable.close();
  } catch {
    arquivoBackupHandle = null;
    atualizarStatusBackup('Auto-backup local ativo (arquivo desconectado)');
  }
}

async function enviarParaNuvem(payload) {
  if (!supabaseConfigurado()) return false;

  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?on_conflict=loja_id`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        Prefer: 'resolution=merge-duplicates,return=minimal'
      },
      body: JSON.stringify([
        {
          loja_id: LOJA_ID,
          dados: payload.dados,
          atualizado_em: payload.atualizadoEm
        }
      ])
    }
  );

  if (!res.ok) {
    const detalhe = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${detalhe}`);
  }
  return true;
}

async function buscarDaNuvem() {
  if (!supabaseConfigurado()) return null;

  const url = `${SUPABASE_URL}/rest/v1/${SUPABASE_TABLE}?loja_id=eq.${encodeURIComponent(LOJA_ID)}&select=dados,atualizado_em&limit=1`;
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`
    }
  });

  if (!res.ok) {
    const detalhe = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${detalhe}`);
  }

  const rows = await res.json();
  return rows?.[0] ?? null;
}

function aplicarViradaMensalSeNecessario(silencioso = false) {
  const mesAtual = mesAtualChave();
  const mesAnterior = dados.ultimoMesReferencia || mesAtual;
  if (mesAnterior === mesAtual) return false;

  const vendasDoMes = dados.vendas.filter(v => mesAtualChave(v.data) === mesAnterior);
  const totalVendidoMes = vendasDoMes.reduce((acc, v) => acc + Number(v.total || 0), 0);
  const totalRecebidoMes = vendasDoMes.reduce((acc, v) => acc + Number(v.pago || 0), 0);
  const aReceberPreservado = dados.vendas
    .filter(v => Number(v.pago || 0) < Number(v.total || 0))
    .reduce((acc, v) => acc + (Number(v.total || 0) - Number(v.pago || 0)), 0);

  const snapshot = {
    mes: mesAnterior,
    salvoEm: new Date().toISOString(),
    totalVendido: totalVendidoMes,
    totalRecebido: totalRecebidoMes,
    aReceberPreservado,
    quantidadeVendas: vendasDoMes.length,
    custoMedioProdutos: dados.produtos.length
      ? dados.produtos.reduce((acc, p) => acc + Number(p.custo || 0), 0) / dados.produtos.length
      : 0,
    vendasSnapshot: vendasDoMes,
    clientesSnapshot: dados.clientes,
    produtosSnapshot: dados.produtos.map(p => ({ ...p, foto: '' }))
  };

  const idxExistente = dados.historicoMensal.findIndex(h => h.mes === mesAnterior);
  if (idxExistente >= 0) {
    dados.historicoMensal[idxExistente] = snapshot;
  } else {
    dados.historicoMensal.unshift(snapshot);
  }

  dados.vendas = dados.vendas.filter(v => Number(v.pago || 0) < Number(v.total || 0));
  dados.ocultadosVendaIds = [];
  dados.ultimoMesReferencia = mesAtual;
  mesSelecionadoBalanco = mesAtual;
  salvarPrefsUI();

  if (!silencioso) {
    alert(`Novo mês detectado (${mesAtual}). O fechamento de ${mesAnterior} foi salvo no histórico e os valores a receber foram preservados.`);
  }
  return true;
}

async function sincronizarComNuvem(forcarEnvioSeVazio = false) {
  if (!supabaseConfigurado() || syncEmAndamento) return;
  syncEmAndamento = true;

  try {
    const remoto = await buscarDaNuvem();
    const estadoRemoto = normalizarEstado(remoto?.dados);
    const tempoRemoto = remoto?.atualizado_em ? Date.parse(remoto.atualizado_em) : 0;
    const tempoLocal = ultimoAtualizadoEm ? Date.parse(ultimoAtualizadoEm) : 0;

    if (estadoRemoto && (!tempoLocal || tempoRemoto > tempoLocal)) {
      dados = estadoRemoto;
      ultimoAtualizadoEm = remoto.atualizado_em;
      const virou = aplicarViradaMensalSeNecessario(true);
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ atualizadoEm: ultimoAtualizadoEm, dados }));
      localStorage.setItem(AUTO_BACKUP_KEY, JSON.stringify({ versao: 1, atualizadoEm: ultimoAtualizadoEm, dados }));
      renderizarTudo();
      if (virou) salvar();

      const hora = new Date(ultimoAtualizadoEm).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      atualizarStatusBackup(`Nuvem sincronizada (${hora})`);
      return;
    }

    const temDadosLocais = dados.clientes.length > 0 || dados.produtos.length > 0 || dados.vendas.length > 0;
    if (!remoto && (temDadosLocais || forcarEnvioSeVazio)) {
      const agora = new Date().toISOString();
      ultimoAtualizadoEm = agora;
      await enviarParaNuvem({ atualizadoEm: agora, dados });
      const hora = new Date(agora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      atualizarStatusBackup(`Nuvem ativa (${hora})`);
      return;
    }

    if (remoto) {
      const hora = new Date(remoto.atualizado_em || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      atualizarStatusBackup(`Nuvem sincronizada (${hora})`);
    }
  } catch (err) {
    console.warn('Falha ao sincronizar com Supabase:', err);
    atualizarStatusBackup('Offline/Local (falha na nuvem)', true);
  } finally {
    syncEmAndamento = false;
  }
}

function salvar() {
  const agora = new Date().toISOString();
  ultimoAtualizadoEm = agora;
  const payload = {
    versao: 1,
    atualizadoEm: agora,
    dados
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    localStorage.setItem(AUTO_BACKUP_KEY, JSON.stringify(payload));
  } catch {
    atualizarStatusBackup('Erro: limite de espaço local atingido', true);
    alert('Limite de armazenamento local atingido. Remova fotos grandes ou restaure um arquivo.');
    renderizarTudo();
    return;
  }

  const horaFormatada = new Date(agora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  atualizarStatusBackup(
    arquivoBackupHandle
      ? `Auto-backup PC ${horaFormatada}`
      : `Salvando na nuvem (${horaFormatada})...`
  );

  void gravarBackupArquivoVinculado(payload);

  enviarParaNuvem(payload)
    .then(() => {
      const horaOk = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      atualizarStatusBackup(arquivoBackupHandle ? `PC + Nuvem ${horaOk}` : `Nuvem sincronizada (${horaOk})`);
    })
    .catch(err => {
      console.warn('Erro ao salvar na nuvem:', err);
      atualizarStatusBackup(`Salvo local (nuvem pendente ${horaFormatada})`, true);
    });

  renderizarTudo();
}

function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatarData(iso) {
  if (!iso) return '-';
  const [ano, mes, dia] = iso.split('-');
  return `${dia}/${mes}/${ano}`;
}

function hojeISO() {
  return new Date().toISOString().split('T')[0];
}

function obterItensVenda(venda) {
  if (Array.isArray(venda.itens) && venda.itens.length > 0) {
    return venda.itens;
  }
  return [{ produtoId: venda.produtoId, qtd: venda.qtd, precoUnit: venda.total / (venda.qtd || 1) }];
}

// ===== NAVEGAÇÃO ENTRE ABAS =====
document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

// ===== CADASTRO DE CLIENTES =====
document.getElementById('form-cliente').addEventListener('submit', e => {
  e.preventDefault();
  const nome = document.getElementById('cliente-nome').value.trim();
  const telefone = document.getElementById('cliente-telefone').value.replace(/\D/g, '');
  if (!nome) return;

  dados.clientes.push({ id: Date.now().toString(), nome, telefone });
  e.target.reset();
  salvar();
});

function excluirCliente(id) {
  if (!confirm('Tem certeza que deseja excluir este cliente?')) return;
  dados.clientes = dados.clientes.filter(c => c.id !== id);
  salvar();
}

// ===== COMPRESSÃO DE FOTO (OPCIONAL) =====
function processarFotoProduto(file, maxLargura = 480, qualidade = 0.72) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');

    const reader = new FileReader();
    reader.onload = ev => {
      const img = new Image();
      img.onload = () => {
        const escala = Math.min(1, maxLargura / img.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * escala);
        canvas.height = Math.round(img.height * escala);

        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', qualidade));
      };
      img.onerror = reject;
      img.src = ev.target.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ===== CADASTRO DE PRODUTOS =====
document.getElementById('form-produto').addEventListener('submit', async e => {
  e.preventDefault();
  const nome = document.getElementById('produto-nome').value.trim();
  const custo = parseFloat(document.getElementById('produto-custo').value) || 0;
  const venda = parseFloat(document.getElementById('produto-venda').value) || 0;
  const arquivoFoto = document.getElementById('produto-foto').files[0];

  let foto = '';
  try {
    foto = await processarFotoProduto(arquivoFoto);
  } catch {
    alert('Não foi possível ler a foto. O produto será salvo sem imagem.');
  }

  dados.produtos.push({ id: Date.now().toString(), nome, custo, venda, foto });
  e.target.reset();
  salvar();
});

function excluirProduto(id) {
  if (!confirm('Tem certeza que deseja excluir este produto?')) return;
  dados.produtos = dados.produtos.filter(p => p.id !== id);
  carrinho = carrinho.filter(item => item.produtoId !== id);
  renderizarCarrinho();
  salvar();
}

// ===== CARRINHO E REGISTRO DE VENDAS =====
function renderizarCarrinho() {
  const tbody = document.getElementById('tabela-carrinho');
  let totalGeral = 0;

  if (carrinho.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" style="color:var(--text-muted)">Nenhum produto adicionado ainda. Selecione acima e clique em "+ Adicionar Produto".</td></tr>`;
    document.getElementById('venda-total-preview').textContent = formatarMoeda(0);
    return;
  }

  tbody.innerHTML = carrinho.map((item, idx) => {
    const prod = dados.produtos.find(p => p.id === item.produtoId);
    const nome = prod ? prod.nome : 'Produto removido';
    const subtotal = item.qtd * item.precoUnit;
    totalGeral += subtotal;

    return `
      <tr>
        <td><strong>${nome}</strong></td>
        <td>${item.qtd}</td>
        <td>${formatarMoeda(item.precoUnit)}</td>
        <td style="color: var(--success); font-weight: 600">${formatarMoeda(subtotal)}</td>
        <td><button type="button" class="btn-del" onclick="removerDoCarrinho(${idx})">Remover</button></td>
      </tr>
    `;
  }).join('');

  document.getElementById('venda-total-preview').textContent = formatarMoeda(totalGeral);
}

function removerDoCarrinho(index) {
  carrinho.splice(index, 1);
  renderizarCarrinho();
}

document.getElementById('btn-add-item').addEventListener('click', () => {
  const prodSelect = document.getElementById('venda-produto');
  const qtdInput = document.getElementById('venda-qtd');
  const produtoId = prodSelect.value;
  const qtd = parseInt(qtdInput.value) || 0;

  const produto = dados.produtos.find(p => p.id === produtoId);
  if (!produto) {
    alert('Selecione um produto válido para adicionar.');
    return;
  }
  if (qtd < 1) {
    alert('A quantidade deve ser pelo menos 1.');
    return;
  }

  const existente = carrinho.find(i => i.produtoId === produtoId);
  if (existente) {
    existente.qtd += qtd;
  } else {
    carrinho.push({ produtoId, qtd, precoUnit: produto.venda });
  }

  prodSelect.value = '';
  qtdInput.value = 1;
  renderizarCarrinho();
});

document.getElementById('form-venda').addEventListener('submit', e => {
  e.preventDefault();
  const clienteId = document.getElementById('venda-cliente').value;
  const pago = parseFloat(document.getElementById('venda-pago').value) || 0;
  const dataCombinada = document.getElementById('venda-data-combinada').value;

  if (!clienteId) {
    alert('Selecione um cliente!');
    return;
  }
  if (carrinho.length === 0) {
    alert('Adicione pelo menos um produto à venda clicando em "+ Adicionar Produto"!');
    return;
  }

  const total = carrinho.reduce((acc, item) => acc + (item.qtd * item.precoUnit), 0);

  dados.vendas.unshift({
    id: Date.now().toString(),
    data: hojeISO(),
    clienteId,
    itens: [...carrinho],
    total,
    pago: Math.min(pago, total),
    dataCombinada: pago < total ? dataCombinada : ''
  });

  carrinho = [];
  e.target.reset();
  document.getElementById('venda-qtd').value = 1;
  document.getElementById('venda-pago').value = 0;
  renderizarCarrinho();
  salvar();
  alert('Venda registrada com sucesso!');
});

// ===== DAR BAIXA EM DÍVIDA DO CLIENTE =====
function receberPagamento(clienteId) {
  const vendasPendentes = dados.vendas.filter(v => v.clienteId === clienteId && v.pago < v.total);
  const dividaTotal = vendasPendentes.reduce((acc, v) => acc + (v.total - v.pago), 0);

  const entrada = prompt(`Dívida atual: ${formatarMoeda(dividaTotal)}\nDigite o valor recebido agora (use ponto para centavos, ex: 50.00):`);
  if (!entrada) return;

  let valorRestante = parseFloat(entrada.replace(',', '.'));
  if (isNaN(valorRestante) || valorRestante <= 0) return;

  for (const v of vendasPendentes) {
    if (valorRestante <= 0) break;
    const falta = v.total - v.pago;
    if (valorRestante >= falta) {
      v.pago = v.total;
      v.dataCombinada = '';
      valorRestante -= falta;
    } else {
      v.pago += valorRestante;
      valorRestante = 0;
    }
  }
  salvar();
}

// ===== FILTRO RANKING PRODUTOS =====
document.getElementById('filtro-ranking').addEventListener('change', renderizarProdutos);

// ===== CONTROLES DE BALANÇO MENSAL / OCULTAR RECEBIDOS =====
document.getElementById('btn-toggle-recebidos-tela')?.addEventListener('click', () => {
  ocultarRecebidosNaTela = !ocultarRecebidosNaTela;
  if (ocultarRecebidosNaTela) {
    const idsQuitados = dados.vendas
      .filter(v => Number(v.pago || 0) >= Number(v.total || 0))
      .map(v => v.id);
    dados.ocultadosVendaIds = Array.from(new Set([...(dados.ocultadosVendaIds || []), ...idsQuitados]));
  }
  salvarPrefsUI();
  salvar();
});

document.getElementById('filtro-mes-balanco')?.addEventListener('change', e => {
  mesSelecionadoBalanco = e.target.value;
  salvarPrefsUI();
  renderizarDashboard();
});

document.getElementById('btn-fechar-mes-agora')?.addEventListener('click', () => {
  const mesAlvo = mesSelecionadoBalanco || mesAtualChave();
  if (!confirm(`Salvar fechamento de ${mesAlvo} no histórico e zerar os contadores desse mês (mantendo valores a receber)?`)) return;

  const vendasDoMes = dados.vendas.filter(v => mesAtualChave(v.data) === mesAlvo);
  const totalVendidoMes = vendasDoMes.reduce((acc, v) => acc + Number(v.total || 0), 0);
  const totalRecebidoMes = vendasDoMes.reduce((acc, v) => acc + Number(v.pago || 0), 0);
  const aReceberPreservado = dados.vendas
    .filter(v => Number(v.pago || 0) < Number(v.total || 0))
    .reduce((acc, v) => acc + (Number(v.total || 0) - Number(v.pago || 0)), 0);

  const snapshot = {
    mes: mesAlvo,
    salvoEm: new Date().toISOString(),
    totalVendido: totalVendidoMes,
    totalRecebido: totalRecebidoMes,
    aReceberPreservado,
    quantidadeVendas: vendasDoMes.length,
    custoMedioProdutos: dados.produtos.length
      ? dados.produtos.reduce((acc, p) => acc + Number(p.custo || 0), 0) / dados.produtos.length
      : 0,
    vendasSnapshot: vendasDoMes,
    clientesSnapshot: dados.clientes,
    produtosSnapshot: dados.produtos.map(p => ({ ...p, foto: '' }))
  };

  const idx = dados.historicoMensal.findIndex(h => h.mes === mesAlvo);
  if (idx >= 0) dados.historicoMensal[idx] = snapshot;
  else dados.historicoMensal.unshift(snapshot);

  dados.vendas = dados.vendas.filter(
    v => mesAtualChave(v.data) !== mesAlvo || Number(v.pago || 0) < Number(v.total || 0)
  );
  dados.ocultadosVendaIds = [];
  salvar();
  alert(`Fechamento de ${mesAlvo} salvo no histórico.`);
});

// ===== AUTO-BACKUP EM ARQUIVO (DESKTOP) + RESTAURAR =====
document.getElementById('btn-vincular-arquivo').addEventListener('click', async () => {
  if (!window.showSaveFilePicker) {
    alert('Seu navegador não suporta gravação automática em arquivo. O auto-backup interno continua ativo.');
    return;
  }

  try {
    arquivoBackupHandle = await window.showSaveFilePicker({
      suggestedName: 'backup-loja-auto.json',
      types: [{ description: 'Arquivo JSON', accept: { 'application/json': ['.json'] } }]
    });

    const payload = { versao: 1, atualizadoEm: new Date().toISOString(), dados };
    await gravarBackupArquivoVinculado(payload);
    atualizarStatusBackup('Auto-backup PC vinculado');
  } catch {
    // Usuário cancelou o seletor de arquivo
  }
});

document.getElementById('input-importar').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const importado = JSON.parse(ev.target.result);
      const estado = normalizarEstado(importado?.dados ?? importado);
      if (estado) {
        dados = estado;
        salvar();
        alert('Dados restaurados com sucesso!');
      } else {
        alert('Arquivo de backup inválido.');
      }
    } catch {
      alert('Arquivo de backup inválido.');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

// ===== RENDERIZAÇÃO =====
function renderizarDashboard() {
  const mesesDisponiveis = Array.from(new Set([
    mesAtualChave(),
    ...dados.vendas.map(v => mesAtualChave(v.data)),
    ...dados.historicoMensal.map(h => h.mes)
  ])).sort().reverse();

  const selectMes = document.getElementById('filtro-mes-balanco');
  if (selectMes) {
    if (!mesSelecionadoBalanco || !mesesDisponiveis.includes(mesSelecionadoBalanco)) {
      mesSelecionadoBalanco = mesesDisponiveis[0] || mesAtualChave();
    }
    selectMes.innerHTML = mesesDisponiveis
      .map(m => `<option value="${m}" ${m === mesSelecionadoBalanco ? 'selected' : ''}>${m}</option>`)
      .join('');
  }

  const btnToggle = document.getElementById('btn-toggle-recebidos-tela');
  if (btnToggle) {
    btnToggle.textContent = ocultarRecebidosNaTela
      ? 'Exibir já recebidos na tela'
      : 'Ocultar já recebidos da tela';
  }

  const vendasDoMes = dados.vendas.filter(v => mesAtualChave(v.data) === mesSelecionadoBalanco);
  const snapshotMes = dados.historicoMensal.find(h => h.mes === mesSelecionadoBalanco);

  const totalVendido = vendasDoMes.length > 0 || !snapshotMes
    ? vendasDoMes.reduce((acc, v) => acc + Number(v.total || 0), 0)
    : Number(snapshotMes.totalVendido || 0);

  const totalRecebidoBruto = vendasDoMes.length > 0 || !snapshotMes
    ? vendasDoMes.reduce((acc, v) => acc + Number(v.pago || 0), 0)
    : Number(snapshotMes.totalRecebido || 0);

  const totalRecebidoTela = ocultarRecebidosNaTela ? 0 : totalRecebidoBruto;

  const totalPendente = dados.vendas
    .filter(v => Number(v.pago || 0) < Number(v.total || 0))
    .reduce((acc, v) => acc + (Number(v.total || 0) - Number(v.pago || 0)), 0);

  const custoMedio = dados.produtos.length
    ? dados.produtos.reduce((acc, p) => acc + Number(p.custo || 0), 0) / dados.produtos.length
    : 0;

  document.getElementById('stat-vendido').textContent = formatarMoeda(totalVendido);
  document.getElementById('stat-recebido').textContent = formatarMoeda(totalRecebidoTela);
  document.getElementById('stat-pendente').textContent = formatarMoeda(totalPendente);
  document.getElementById('stat-custo-medio').textContent = formatarMoeda(custoMedio);

  const hoje = hojeISO();
  const alertasEl = document.getElementById('lista-alertas');
  const atrasados = dados.vendas.filter(v => v.pago < v.total && v.dataCombinada && v.dataCombinada <= hoje);

  if (atrasados.length === 0) {
    alertasEl.innerHTML = `<p style="color: var(--text-muted); font-size: 0.9rem;">Nenhuma cobrança vencendo hoje ou atrasada. Tudo em dia! 🎉</p>`;
  } else {
    alertasEl.innerHTML = atrasados.map(v => {
      const cli = dados.clientes.find(c => c.id === v.clienteId) || { nome: 'Cliente removido', telefone: '' };
      const falta = v.total - v.pago;
      const ehHoje = v.dataCombinada === hoje;
      const msg = encodeURIComponent(`Olá ${cli.nome}! Tudo bem? Passando para lembrar do pagamento pendente de ${formatarMoeda(falta)}, combinado para ${formatarData(v.dataCombinada)}.`);
      const wppLink = cli.telefone ? `https://wa.me/55${cli.telefone}?text=${msg}` : '#';

      return `
        <div class="alerta-item ${ehHoje ? 'hoje' : ''}">
          <div>
            <strong>${cli.nome}</strong> — Deve ${formatarMoeda(falta)}<br>
            <small>${ehHoje ? 'Vence HOJE' : 'Atrasado desde ' + formatarData(v.dataCombinada)}</small>
          </div>
          <div>
            ${cli.telefone ? `<a href="${wppLink}" target="_blank" class="btn-link btn-wpp">Cobrar no WhatsApp</a>` : ''}
            <button class="btn-pay" onclick="receberPagamento('${v.clienteId}')">Receber</button>
          </div>
        </div>
      `;
    }).join('');
  }

  const ocultadosSet = new Set(dados.ocultadosVendaIds || []);
  const vendasVisiveis = dados.vendas
    .filter(v => mesAtualChave(v.data) === mesSelecionadoBalanco)
    .filter(v => {
      if (!ocultarRecebidosNaTela) return true;
      const quitado = Number(v.pago || 0) >= Number(v.total || 0);
      return !quitado && !ocultadosSet.has(v.id);
    });

  const tbody = document.getElementById('tabela-ultimas-vendas');
  tbody.innerHTML = vendasVisiveis.slice(0, 15).map(v => {
    const cli = dados.clientes.find(c => c.id === v.clienteId)?.nome || 'Removido';
    const resumoProdutos = obterItensVenda(v).map(item => {
      const prod = dados.produtos.find(p => p.id === item.produtoId)?.nome || 'Removido';
      return `${item.qtd}x ${prod}`;
    }).join(', ');
    const quitado = v.pago >= v.total;
    const pagoExibido = ocultarRecebidosNaTela && quitado ? 0 : v.pago;
    return `
      <tr>
        <td>${formatarData(v.data)}</td>
        <td>${cli}</td>
        <td>${resumoProdutos}</td>
        <td>${formatarMoeda(v.total)}</td>
        <td>${formatarMoeda(pagoExibido)}</td>
        <td><span class="badge ${quitado ? 'pago' : 'pendente'}">${quitado ? 'Pago' : 'Fiado'}</span></td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="6" style="color:var(--text-muted)">Nenhuma venda visível para este filtro.</td></tr>`;

  const tbodyHist = document.getElementById('tabela-historico-mensal');
  if (tbodyHist) {
    tbodyHist.innerHTML = dados.historicoMensal.map(h => `
      <tr>
        <td><strong>${h.mes}</strong></td>
        <td>${formatarMoeda(h.totalVendido)}</td>
        <td>${formatarMoeda(h.totalRecebido)}</td>
        <td style="color:var(--warning)">${formatarMoeda(h.aReceberPreservado)}</td>
        <td>${h.quantidadeVendas}</td>
        <td>${h.salvoEm ? new Date(h.salvoEm).toLocaleString('pt-BR') : '-'}</td>
      </tr>
    `).join('') || `<tr><td colspan="6" style="color:var(--text-muted)">Nenhum fechamento mensal salvo ainda.</td></tr>`;
  }
}

function renderizarClientes() {
  const tbody = document.getElementById('tabela-clientes');
  const select = document.getElementById('venda-cliente');

  select.innerHTML = `<option value="">Selecione...</option>` +
    dados.clientes.map(c => `<option value="${c.id}">${c.nome}</option>`).join('');

  tbody.innerHTML = dados.clientes.map(c => {
    const pendentes = dados.vendas.filter(v => v.clienteId === c.id && v.pago < v.total);
    const divida = pendentes.reduce((acc, v) => acc + (v.total - v.pago), 0);
    const datas = pendentes.map(v => v.dataCombinada).filter(Boolean).sort();
    const proxData = datas[0] ? formatarData(datas[0]) : '-';

    return `
      <tr>
        <td><strong>${c.nome}</strong></td>
        <td>${c.telefone || '-'}</td>
        <td style="color: ${divida > 0 ? 'var(--warning)' : 'var(--success)'}; font-weight:600">${formatarMoeda(divida)}</td>
        <td>${proxData}</td>
        <td>
          ${divida > 0 ? `<button class="btn-pay" onclick="receberPagamento('${c.id}')">Dar Baixa</button>` : ''}
          <button class="btn-del" onclick="excluirCliente('${c.id}')">Excluir</button>
        </td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="5" style="color:var(--text-muted)">Nenhum cliente cadastrado.</td></tr>`;
}

function renderizarProdutos() {
  const tbody = document.getElementById('tabela-produtos');
  const select = document.getElementById('venda-produto');
  const ordem = document.getElementById('filtro-ranking').value;

  select.innerHTML = `<option value="">Selecione...</option>` +
    dados.produtos.map(p => `<option value="${p.id}">${p.nome} (${formatarMoeda(p.venda)})</option>`).join('');

  const lista = dados.produtos.map(p => {
    const qtdVendida = dados.vendas.reduce((acc, v) => {
      const somaNestaVenda = obterItensVenda(v)
        .filter(item => item.produtoId === p.id)
        .reduce((s, item) => s + item.qtd, 0);
      return acc + somaNestaVenda;
    }, 0);
    return { ...p, qtdVendida };
  });

  lista.sort((a, b) => ordem === 'mais' ? b.qtdVendida - a.qtdVendida : a.qtdVendida - b.qtdVendida);

  tbody.innerHTML = lista.map(p => {
    const thumb = p.foto
      ? `<img src="${p.foto}" alt="${p.nome}" class="produto-thumb">`
      : `<div class="produto-thumb-placeholder" title="Sem foto">🛏️</div>`;

    return `
      <tr>
        <td>${thumb}</td>
        <td><strong>${p.nome}</strong></td>
        <td>${formatarMoeda(p.custo)}</td>
        <td>${formatarMoeda(p.venda)}</td>
        <td style="color: var(--success)">${formatarMoeda(p.venda - p.custo)}</td>
        <td><strong>${p.qtdVendida}</strong></td>
        <td><button class="btn-del" onclick="excluirProduto('${p.id}')">Excluir</button></td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="7" style="color:var(--text-muted)">Nenhum produto cadastrado.</td></tr>`;
}

function renderizarTudo() {
  renderizarDashboard();
  renderizarClientes();
  renderizarProdutos();
  renderizarCarrinho();
}

const virouNaAbertura = aplicarViradaMensalSeNecessario(false);
renderizarTudo();
if (virouNaAbertura || !localStorage.getItem(AUTO_BACKUP_KEY)) {
  salvar();
}
void sincronizarComNuvem(true);

window.addEventListener('focus', () => {
  void sincronizarComNuvem(false);
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    void sincronizarComNuvem(false);
  }
});