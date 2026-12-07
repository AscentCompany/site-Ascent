(function () {
  function obterJanelaParam() {
    return window.FiltroDashboard ? FiltroDashboard.obterJanela() : "1_ano";
  }

  function montarUrlRecomendacoes(origem) {
    var companhiaId = Number(sessionStorage.COMPANHIA_USUARIO) || 1;
    var cargoId = Number(sessionStorage.CARGO_USUARIO) || 0;
    var janela = encodeURIComponent(obterJanelaParam());
    var orig = encodeURIComponent(origem || "todas");
    return "/api/recomendacoes/" + companhiaId + "?janela=" + janela + "&origem=" + orig + "&idCargo=" + cargoId;
  }

  function controlarLinkCentralRecomendacoes() {
    if (typeof usuarioTemFuncionalidade !== "function") {
      return;
    }
    var links = document.querySelectorAll(".recomendacoes-link");
    if (!links.length) {
      return;
    }
    usuarioTemFuncionalidade("Visualizar Central Recomendacoes")
      .then(function (podeAcessar) {
        links.forEach(function (link) {
          link.style.display = podeAcessar ? "" : "none";
        });
      })
      .catch(function () {});
  }

  function renderizarEstadoPainel(container, mensagem) {
    container.textContent = "";
    var msg = document.createElement("div");
    msg.className = "recomendacao-estado";
    msg.textContent = mensagem;
    container.appendChild(msg);
  }

  function criarCardPainel(rec) {
    var item = document.createElement("div");
    item.className = "recomendacao-item";

    var info = document.createElement("div");
    info.className = "rec-info";

    var icon = document.createElement("div");
    icon.className = "rec-icon";
    var i = document.createElement("i");
    i.className = "fa-regular fa-clock";
    icon.appendChild(i);

    var textos = document.createElement("div");
    textos.className = "rec-textos";

    var titulo = document.createElement("span");
    titulo.className = "rec-titulo";
    titulo.textContent = rec.titulo;
    titulo.title = rec.descricao ? (rec.titulo + " — " + rec.descricao) : rec.titulo;

    var sub = document.createElement("span");
    sub.className = "rec-sub";
    sub.textContent = rec.motivo;
    sub.title = rec.motivo;

    textos.append(titulo, sub);
    info.append(icon, textos);

    var tag = document.createElement("span");
    var classePrioridade = rec.prioridade === "alta" || rec.prioridade === "media" || rec.prioridade === "baixa"
      ? rec.prioridade
      : "baixa";
    tag.className = "rec-tag tag-" + classePrioridade;
    tag.textContent = rec.rotuloPrioridade || "Baixa";

    item.append(info, tag);
    return item;
  }

  function carregarPainelRecomendacoes(origemDashboard) {
    var container = document.getElementById("lista-recomendacoes");
    if (!container) {
      return;
    }

    controlarLinkCentralRecomendacoes();
    renderizarEstadoPainel(container, "Carregando recomendações...");

    fetch(montarUrlRecomendacoes(origemDashboard))
      .then(function (resposta) {
        if (!resposta.ok) {
          throw new Error("Erro HTTP: " + resposta.status);
        }
        return resposta.json();
      })
      .then(function (json) {
        if (!json.sucesso || !json.dados) {
          throw new Error("Resposta inválida da API");
        }

        var tituloSpan = document.getElementById("titulo-painel-recomendacoes");
        if (tituloSpan && json.dados.anoReferencia) {
          tituloSpan.textContent = "Painel de Recomendações (" + json.dados.anoReferencia + ")";
        }

        var lista = Array.isArray(json.dados.recomendacoes)
          ? json.dados.recomendacoes.slice(0, 3)
          : [];

        if (lista.length === 0) {
          renderizarEstadoPainel(container, "Nenhuma recomendação disponível no período selecionado.");
          return;
        }

        container.textContent = "";
        lista.forEach(function (rec) {
          container.appendChild(criarCardPainel(rec));
        });
      })
      .catch(function (erro) {
        console.error("Erro ao carregar painel de recomendações:", erro);
        renderizarEstadoPainel(container, "Não foi possível carregar as recomendações.");
      });
  }

  function temFuncionalidadeNormalizada(lista, nomeEsperado) {
    if (!Array.isArray(lista)) return false;
    var normalizar = typeof normalizarNomeFuncionalidade === "function"
      ? normalizarNomeFuncionalidade
      : function (s) { return String(s || "").toLowerCase().trim(); };
    var alvo = normalizar(nomeEsperado);
    return lista.some(function (f) {
      return normalizar(f) === alvo;
    });
  }

  function resolverOrigemPelasPermissoes() {
    if (typeof carregarFuncionalidadesCargo !== "function") {
      return Promise.resolve({ origem: "todas", podeOperacoes: true, podeRotas: true });
    }

    return carregarFuncionalidadesCargo()
      .then(function (funcionalidades) {
        var podeOperacoes = temFuncionalidadeNormalizada(funcionalidades, "Visualizar Dashboard Operacoes");
        var podeRotas = temFuncionalidadeNormalizada(funcionalidades, "Visualizar Dashboard Rotas");
        var origem = null;

        if (podeOperacoes && podeRotas) {
          origem = "todas";
        } else if (podeOperacoes) {
          origem = "operacoes";
        } else if (podeRotas) {
          origem = "rotas";
        }

        return {
          origem: origem,
          podeOperacoes: podeOperacoes,
          podeRotas: podeRotas
        };
      })
      .catch(function () {
        return { origem: null, podeOperacoes: false, podeRotas: false };
      });
  }

  function criarLinhaCentral(rec, exibirOrigem) {
    var prioridade = rec.prioridade === "alta" || rec.prioridade === "media" || rec.prioridade === "baixa"
      ? rec.prioridade
      : "baixa";

    var artigo = document.createElement("article");
    artigo.className = "linha-recomendacao";
    artigo.dataset.prioridade = prioridade;

    var colRec = document.createElement("div");
    colRec.className = "col-rec";

    var linhaTitulo = document.createElement("div");
    linhaTitulo.className = "rec-titulo-linha";

    var spanTitulo = document.createElement("span");
    spanTitulo.className = "rec-titulo";
    spanTitulo.textContent = rec.titulo;
    linhaTitulo.appendChild(spanTitulo);

    if (exibirOrigem && rec.rotuloOrigem) {
      var badgeOrigem = document.createElement("span");
      badgeOrigem.className = "rec-origem-tag origem-" + (rec.origem === "operacoes" ? "operacoes" : "rotas");
      badgeOrigem.textContent = rec.rotuloOrigem;
      linhaTitulo.appendChild(badgeOrigem);
    }

    var spanDesc = document.createElement("span");
    spanDesc.className = "rec-desc";
    spanDesc.textContent = rec.descricao || "";

    colRec.append(linhaTitulo, spanDesc);

    var colMotivo = document.createElement("div");
    colMotivo.className = "col-motivo";
    colMotivo.textContent = rec.motivo || "--";

    var colPrioridade = document.createElement("div");
    colPrioridade.className = "col-prioridade";

    var tag = document.createElement("span");
    tag.className = "rec-tag tag-" + prioridade;
    tag.textContent = rec.rotuloPrioridade || "Baixa";
    colPrioridade.appendChild(tag);

    artigo.append(colRec, colMotivo, colPrioridade);
    return artigo;
  }

  function aplicarFiltroPrioridadeCentral(mensagemVaziaPadrao) {
    var btnAtivo = document.querySelector(".filtro-btn.ativo");
    var prioridadeEscolhida = btnAtivo ? btnAtivo.dataset.prioridade : "todas";
    var linhas = document.querySelectorAll("#lista-recomendacoes .linha-recomendacao");
    var vazioMsg = document.getElementById("rec-vazio");

    if (!vazioMsg) return;

    if (linhas.length === 0) {
      vazioMsg.textContent = mensagemVaziaPadrao || "Nenhuma recomendação disponível no período selecionado.";
      vazioMsg.style.display = "block";
      return;
    }

    var visiveis = 0;
    linhas.forEach(function (linha) {
      if (prioridadeEscolhida === "todas" || linha.dataset.prioridade === prioridadeEscolhida) {
        linha.classList.remove("oculta");
        visiveis++;
      } else {
        linha.classList.add("oculta");
      }
    });

    if (visiveis === 0) {
      vazioMsg.textContent = "Nenhuma recomendação encontrada para esta prioridade.";
      vazioMsg.style.display = "block";
    } else {
      vazioMsg.style.display = "none";
    }
  }

  function atualizarSubtituloCentral(permissaoInfo, anoReferencia) {
    var subtitulo = document.getElementById("central-subtitulo");
    if (!subtitulo) return;

    var escopoTexto = "Insights e ações para otimizar suas operações";
    if (permissaoInfo.podeOperacoes && permissaoInfo.podeRotas) {
      escopoTexto = "Insights consolidados das KPIs de Operações e Rotas";
    } else if (permissaoInfo.podeOperacoes) {
      escopoTexto = "Insights baseados nas KPIs de Operações";
    } else if (permissaoInfo.podeRotas) {
      escopoTexto = "Insights baseados nas KPIs de Rotas";
    }

    if (anoReferencia) {
      subtitulo.textContent = escopoTexto + " (" + anoReferencia + ")";
    } else {
      subtitulo.textContent = escopoTexto;
    }
  }

  function inicializarCentralRecomendacoes() {
    var listaEl = document.getElementById("lista-recomendacoes");
    var vazioMsg = document.getElementById("rec-vazio");
    if (!listaEl) return;

    var mensagemVaziaAtual = "Nenhuma recomendação disponível no período selecionado.";
    var botoesFiltro = document.querySelectorAll(".filtro-btn");

    botoesFiltro.forEach(function (btn) {
      btn.addEventListener("click", function () {
        botoesFiltro.forEach(function (b) { b.classList.remove("ativo"); });
        btn.classList.add("ativo");
        aplicarFiltroPrioridadeCentral(mensagemVaziaAtual);
      });
    });

    function carregarDados() {
      listaEl.textContent = "";
      if (vazioMsg) {
        vazioMsg.textContent = "Carregando recomendações...";
        vazioMsg.style.display = "block";
      }

      resolverOrigemPelasPermissoes()
        .then(function (permissaoInfo) {
          if (!permissaoInfo.origem) {
            mensagemVaziaAtual = "Seu cargo não possui permissão vinculada às dashboards de Rotas ou Operações.";
            atualizarSubtituloCentral(permissaoInfo, null);
            aplicarFiltroPrioridadeCentral(mensagemVaziaAtual);
            return null;
          }

          return fetch(montarUrlRecomendacoes(permissaoInfo.origem))
            .then(function (resposta) {
              if (!resposta.ok) {
                throw new Error("Erro HTTP: " + resposta.status);
              }
              return resposta.json();
            })
            .then(function (json) {
              if (!json.sucesso || !json.dados) {
                throw new Error("Resposta inválida da API");
              }

              var dados = json.dados;
              atualizarSubtituloCentral(permissaoInfo, dados.anoReferencia);

              var recomendacoes = Array.isArray(dados.recomendacoes) ? dados.recomendacoes : [];
              var exibirOrigem = Boolean(dados.mistas);

              listaEl.textContent = "";
              mensagemVaziaAtual = "Nenhuma recomendação disponível no período selecionado.";

              recomendacoes.forEach(function (rec) {
                listaEl.appendChild(criarLinhaCentral(rec, exibirOrigem));
              });

              aplicarFiltroPrioridadeCentral(mensagemVaziaAtual);
            });
        })
        .catch(function (erro) {
          console.error("Erro ao carregar Central de Recomendações:", erro);
          listaEl.textContent = "";
          mensagemVaziaAtual = "Não foi possível carregar as recomendações.";
          aplicarFiltroPrioridadeCentral(mensagemVaziaAtual);
        });
    }

    carregarDados();

    if (window.FiltroDashboard) {
      FiltroDashboard.inicializar(function () {
        carregarDados();
      });
    }
  }

  window.RecomendacoesAscent = {
    carregarPainel: carregarPainelRecomendacoes,
    inicializarCentral: inicializarCentralRecomendacoes
  };
})();
