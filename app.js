// ===== ESTADO INICIAL / ARMAZENAMENTO =====
const STORAGE_KEY = 'enxoval_gestao_v1';
const AUTO_BACKUP_KEY = 'enxoval_gestao_auto_backup_v1';

let arquivoBackupHandle = null;
let carrinho = [];

function estadoVazio() {
  return { clientes: [], produtos: [], vendas: [] };
}

function normalizarEstado(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!Array.isArray(raw.clientes) || !Array.isArray(raw.produtos) || !Array.isArray(raw.vendas)) {
    return null;
  }
  return {
    clientes: raw.clientes,
    produtos: raw.produtos,
    vendas: raw.vendas
  };
}

function carregarEstadoComRecuperacao() {
  let principal = null;
  let espelho = null;

  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
    principal = normalizarEstado(parsed?.dados ?? parsed);
  } catch {
    principal = null;
  }

  try {
    const parsedBackup = JSON.parse(localStorage.getItem(AUTO_BACKUP_KEY));
    espelho = normalizarEstado(parsedBackup?.dados);
  } catch {
    espelho = null;
  }

  if (principal) return principal;
  if (espelho) return espelho;
  return estadoVazio();
}

let dados = carregarEstadoComRecuperacao();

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

function salvar() {
  const agora = new Date().toISOString();
  const payload = {
    versao: 1,
    atualizadoEm: agora,
    dados
  };

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(dados));
    localStorage.setItem(AUTO_BACKUP_KEY, JSON.stringify(payload));
  } catch {
    atualizarStatusBackup('Erro: limite de espaço local atingido', true);
    alert('Limite de armazenamento local atingido. Remova fotos grandes ou restaure um arquivo.');
    renderizarTudo();
    return;
  }

  const horaFormatada = new Date(agora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  atualizarStatusBackup(arquivoBackupHandle ? `Auto-backup PC ${horaFormatada}` : `Auto-backup ativo (${horaFormatada})`);

  void gravarBackupArquivoVinculado(payload);
  renderizarTudo();
}

// Garante espelho inicial mesmo antes da primeira edição
if (!localStorage.getItem(AUTO_BACKUP_KEY)) {
  salvar();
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

// ===== CARRINHO E REGISTRO DE VENDAS (VÁRIOS PRODUTOS) =====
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
  const totalVendido = dados.vendas.reduce((acc, v) => acc + v.total, 0);
  const totalRecebido = dados.vendas.reduce((acc, v) => acc + v.pago, 0);
  const totalPendente = totalVendido - totalRecebido;
  const custoMedio = dados.produtos.length
    ? dados.produtos.reduce((acc, p) => acc + p.custo, 0) / dados.produtos.length
    : 0;

  document.getElementById('stat-vendido').textContent = formatarMoeda(totalVendido);
  document.getElementById('stat-recebido').textContent = formatarMoeda(totalRecebido);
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

  const tbody = document.getElementById('tabela-ultimas-vendas');
  tbody.innerHTML = dados.vendas.slice(0, 15).map(v => {
    const cli = dados.clientes.find(c => c.id === v.clienteId)?.nome || 'Removido';
    const resumoProdutos = obterItensVenda(v).map(item => {
      const prod = dados.produtos.find(p => p.id === item.produtoId)?.nome || 'Removido';
      return `${item.qtd}x ${prod}`;
    }).join(', ');
    const quitado = v.pago >= v.total;
    return `
      <tr>
        <td>${formatarData(v.data)}</td>
        <td>${cli}</td>
        <td>${resumoProdutos}</td>
        <td>${formatarMoeda(v.total)}</td>
        <td>${formatarMoeda(v.pago)}</td>
        <td><span class="badge ${quitado ? 'pago' : 'pendente'}">${quitado ? 'Pago' : 'Fiado'}</span></td>
      </tr>
    `;
  }).join('') || `<tr><td colspan="6" style="color:var(--text-muted)">Nenhuma venda registrada ainda.</td></tr>`;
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

renderizarTudo();