(function () {
  const CHAVE_STORAGE = 'JANELA_DASHBOARD';
  const OPCOES_JANELA = [
    { codigo: '1_ano', texto: '1 ano', anos: 1 },
    { codigo: '3_anos', texto: '3 anos', anos: 3 },
    { codigo: '5_anos', texto: '5 anos', anos: 5 },
    { codigo: '10_anos', texto: '10 anos', anos: 10 },
    { codigo: 'todo_historico', texto: 'Todo o histórico', anos: null, full: true }
  ];

  let callbacksAplicar = [];
  let janelaSelecionadaModal = '1_ano';
  let inicializado = false;

  function encontrarOpcao(codigo) {
    for (let i = 0; i < OPCOES_JANELA.length; i++) {
      if (OPCOES_JANELA[i].codigo === codigo) {
        return OPCOES_JANELA[i];
      }
    }
    return OPCOES_JANELA[0];
  }

  function obterJanela() {
    let salva = sessionStorage.getItem(CHAVE_STORAGE);
    return encontrarOpcao(salva).codigo;
  }

  function obterTextoCurto(codigo) {
    return encontrarOpcao(codigo || obterJanela()).texto;
  }

  function obterRotulo(codigo) {
    let opcao = encontrarOpcao(codigo || obterJanela());
    if (!opcao.anos) {
      return 'Todo o histórico';
    }
    let anoFim = new Date().getFullYear() - 1;
    if (opcao.anos === 1) {
      return String(anoFim);
    }
    let anoInicio = anoFim - (opcao.anos - 1);
    return `${anoInicio}–${anoFim}`;
  }

  function obterQuery(codigo) {
    return '?janela=' + encodeURIComponent(codigo || obterJanela());
  }

  function atualizarBotaoFiltrar() {
    let btn = document.getElementById('btn-filtrar');
    if (!btn) return;

    let texto = obterTextoCurto();
    btn.innerHTML =
      '<span class="btn-filtrar-texto">Filtrar <span class="btn-filtrar-sep">·</span> ' +
      '<span class="btn-filtrar-periodo">' + texto + '</span></span>' +
      '<i class="fi fi-rr-settings-sliders"></i>';
    btn.title = 'Período analisado: ' + obterRotulo();
  }

  function atualizarSelecaoModal(codigo) {
    janelaSelecionadaModal = encontrarOpcao(codigo).codigo;

    let modal = document.getElementById('modal-filtro-dashboard');
    if (!modal) return;

    modal.querySelectorAll('.janela-opcao').forEach(function (el) {
      el.classList.toggle('selecionada', el.dataset.val === janelaSelecionadaModal);
    });

    let preview = document.getElementById('modal-filtro-periodo-valor');
    if (preview) {
      preview.textContent = obterRotulo(janelaSelecionadaModal);
    }
  }

  function garantirModal() {
    let existente = document.getElementById('modal-filtro-dashboard');
    if (existente) return existente;

    let opcoesHtml = OPCOES_JANELA.map(function (op) {
      let classeExtra = op.full ? ' janela-opcao-full' : '';
      return '<label class="janela-opcao' + classeExtra + '" data-val="' + op.codigo + '">' + op.texto + '</label>';
    }).join('');

    let overlay = document.createElement('div');
    overlay.className = 'modal-overlay-alerta';
    overlay.id = 'modal-filtro-dashboard';
    overlay.style.display = 'none';
    overlay.innerHTML =
      '<div class="modal-regra" role="dialog" aria-modal="true" aria-labelledby="modal-filtro-titulo">' +
        '<div class="modal-regra-header">' +
          '<h2 id="modal-filtro-titulo">Filtrar Período</h2>' +
          '<button type="button" class="modal-fechar" id="btn-fechar-modal-filtro" aria-label="Fechar"><i class="fas fa-xmark"></i></button>' +
        '</div>' +
        '<div class="modal-regra-body">' +
          '<div class="form-grupo">' +
            '<label>Janela de análise</label>' +
            '<div class="janela-opcoes">' + opcoesHtml + '</div>' +
            '<div class="modal-filtro-periodo">' +
              '<span>Período analisado</span>' +
              '<strong id="modal-filtro-periodo-valor"></strong>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="modal-regra-footer">' +
          '<button type="button" class="btn-modal-sec" id="btn-cancelar-modal-filtro">Cancelar</button>' +
          '<button type="button" class="btn-modal-prim" id="btn-aplicar-modal-filtro">Aplicar Filtro</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(overlay);

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) {
        fecharModal();
        return;
      }

      let opcao = e.target.closest('.janela-opcao');
      if (opcao && opcao.dataset.val) {
        atualizarSelecaoModal(opcao.dataset.val);
      }
    });

    document.getElementById('btn-fechar-modal-filtro').addEventListener('click', fecharModal);
    document.getElementById('btn-cancelar-modal-filtro').addEventListener('click', fecharModal);
    document.getElementById('btn-aplicar-modal-filtro').addEventListener('click', aplicarFiltro);

    return overlay;
  }

  function abrirModal() {
    let overlay = garantirModal();
    atualizarSelecaoModal(obterJanela());
    overlay.style.display = 'flex';
  }

  function fecharModal() {
    let overlay = document.getElementById('modal-filtro-dashboard');
    if (overlay) {
      overlay.style.display = 'none';
    }
  }

  function aplicarFiltro() {
    let anterior = obterJanela();
    let nova = encontrarOpcao(janelaSelecionadaModal).codigo;

    sessionStorage.setItem(CHAVE_STORAGE, nova);
    atualizarBotaoFiltrar();
    fecharModal();

    if (nova !== anterior) {
      callbacksAplicar.forEach(function (fn) {
        fn(nova);
      });
    }
  }

  function configurarEventosGlobais() {
    if (inicializado) return;
    inicializado = true;

    document.addEventListener('click', function (e) {
      if (e.target.closest('#btn-filtrar')) {
        abrirModal();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        fecharModal();
      }
    });

    atualizarBotaoFiltrar();
  }

  function inicializar(onAplicar) {
    if (typeof onAplicar === 'function' && callbacksAplicar.indexOf(onAplicar) === -1) {
      callbacksAplicar.push(onAplicar);
    }
    configurarEventosGlobais();
    atualizarBotaoFiltrar();
  }

  window.FiltroDashboard = {
    obterJanela: obterJanela,
    obterTextoCurto: obterTextoCurto,
    obterRotulo: obterRotulo,
    obterQuery: obterQuery,
    abrirModal: abrirModal,
    fecharModal: fecharModal,
    inicializar: inicializar
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', configurarEventosGlobais);
  } else {
    configurarEventosGlobais();
  }
})();
