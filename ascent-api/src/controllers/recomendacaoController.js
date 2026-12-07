var kpiModel = require("../models/kpiModel");
var permissaoModel = require("../models/permissaoModel");
var { resolverJanela } = require("../utils/janelaAnalise");

const NOMES_MESES = [
    "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
    "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
];

const ROTULOS_PRIORIDADE = {
    alta: "Alta",
    media: "Média",
    baixa: "Baixa"
};

const PESO_PRIORIDADE = {
    alta: 3,
    media: 2,
    baixa: 1
};

const TTL_CACHE_MS = 15 * 60 * 1000;
let cachePorBloco = new Map();

function obterComCache(chave, carregarFn) {
    let registro = cachePorBloco.get(chave);
    if (registro && Date.now() < registro.expiraEm) {
        return Promise.resolve(registro.dados);
    }

    return carregarFn().then(function (dados) {
        cachePorBloco.set(chave, {
            dados: dados,
            expiraEm: Date.now() + TTL_CACHE_MS
        });
        return dados;
    });
}

function normalizarNomeFuncionalidade(nome) {
    return String(nome || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\bde\s+/gi, "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
}

function temFuncionalidadeLista(lista, nomeEsperado) {
    if (!Array.isArray(lista)) return false;
    let alvo = normalizarNomeFuncionalidade(nomeEsperado);
    return lista.some(function (item) {
        return normalizarNomeFuncionalidade(item) === alvo;
    });
}

function formatarDecimalPtBr(valor, casas) {
    let numero = Number(valor) || 0;
    let fixo = numero.toFixed(casas !== undefined ? casas : 1);
    return fixo.replace(/\.0$/, "").replace(".", ",");
}

function formatarPercentual(valor) {
    return formatarDecimalPtBr(valor, 1) + "%";
}

function montarRecomendacao(id, origem, titulo, descricao, motivo, prioridade, score) {
    return {
        id: id,
        origem: origem,
        rotuloOrigem: origem === "operacoes" ? "Operações" : "Rotas",
        titulo: titulo,
        descricao: descricao,
        motivo: motivo,
        prioridade: prioridade,
        rotuloPrioridade: ROTULOS_PRIORIDADE[prioridade] || "Baixa",
        score: score
    };
}

// =============================================================
// Regras de Operações (4 KPIs)
// =============================================================

function avaliarOcupacaoMedia(dados) {
    let comp = dados && dados.suaCompanhia;
    if (!comp || !(Number(comp.totalAssentos) > 0) || comp.taxaOcupacao === null || comp.taxaOcupacao === undefined) {
        return null;
    }

    let taxaComp = Number(comp.taxaOcupacao);
    let taxaMerc = Number(dados.taxaOcupacaoMercado) || 0;
    let temMercado = Number(dados.totalAssentosMercado) > 0;
    let diffPp = temMercado ? taxaComp - taxaMerc : 0;

    if (taxaComp < 75 && (!temMercado || diffPp <= -5 || taxaComp < 65)) {
        let detalheGap = temMercado
            ? ` (${formatarDecimalPtBr(Math.abs(diffPp), 1)} p.p. abaixo do mercado)`
            : "";
        return montarRecomendacao(
            "op-ocupacao-media",
            "operacoes",
            "Reduzir oferta ociosa de assentos na malha",
            "Readequar frequência ou porte das aeronaves para elevar a ocupação acima do break-even de 75%.",
            `ocupação média de ${formatarPercentual(taxaComp)}${detalheGap}`,
            "alta",
            86 + Math.min(12, Math.round(Math.abs(diffPp)))
        );
    }

    if (taxaComp >= 90) {
        return montarRecomendacao(
            "op-ocupacao-media",
            "operacoes",
            "Ampliar capacidade geral de assentos",
            "Considerar aeronaves maiores ou frequências adicionais para absorver a alta taxa de ocupação.",
            `ocupação média elevada de ${formatarPercentual(taxaComp)}`,
            "alta",
            88
        );
    }

    if (taxaComp < 75 || (temMercado && diffPp <= -2)) {
        let refMerc = temMercado ? ` (mercado: ${formatarPercentual(taxaMerc)})` : "";
        return montarRecomendacao(
            "op-ocupacao-media",
            "operacoes",
            "Otimizar taxa de ocupação média da frota",
            "Ajustar alocação de assentos nos horários de menor embarque para superar a média do setor.",
            `ocupação média de ${formatarPercentual(taxaComp)}${refMerc}`,
            "media",
            60 + Math.min(14, Math.round(Math.abs(diffPp)))
        );
    }

    let refMerc = temMercado ? ` (mercado: ${formatarPercentual(taxaMerc)})` : "";
    return montarRecomendacao(
        "op-ocupacao-media",
        "operacoes",
        "Manter política atual de ocupação da frota",
        "Monitorar o equilíbrio entre assentos ofertados e passageiros embarcados para sustentar o índice atual.",
        `ocupação média de ${formatarPercentual(taxaComp)}${refMerc}`,
        "baixa",
        25
    );
}

function avaliarBenchmarkOcupacao(dados) {
    let comp = dados && dados.suaCompanhia;
    let bench = dados && dados.benchmark;
    if (!comp || !bench || !(Number(comp.totalAssentos) > 0) || !(Number(bench.totalAssentos) > 0)) {
        return null;
    }

    let taxaComp = Number(comp.taxaOcupacao) || 0;
    let taxaBench = Number(bench.taxaOcupacao) || 0;
    let ehLider = Number(comp.idCompanhia) === Number(bench.idCompanhia);
    let gapPp = Math.max(0, taxaBench - taxaComp);
    let nomeBench = bench.nomeCompanhia || "líder do setor";

    if (!ehLider && gapPp >= 12) {
        return montarRecomendacao(
            "op-benchmark",
            "operacoes",
            "Reduzir distância de ocupação frente à líder",
            `Revisar o dimensionamento de assentos para aproximar a eficiência operacional de ${nomeBench}.`,
            `${formatarDecimalPtBr(gapPp, 1)} p.p. abaixo do benchmark (${formatarPercentual(taxaBench)})`,
            "alta",
            81 + Math.min(12, Math.round(gapPp - 10))
        );
    }

    if (!ehLider && gapPp >= 4) {
        return montarRecomendacao(
            "op-benchmark",
            "operacoes",
            "Aproximar ocupação do benchmark do setor",
            `Calibrar oferta de capacidade tendo como referência o aproveitamento da líder (${nomeBench}).`,
            `${formatarDecimalPtBr(gapPp, 1)} p.p. abaixo da líder (${formatarPercentual(taxaBench)})`,
            "media",
            56 + Math.min(12, Math.round(gapPp))
        );
    }

    if (ehLider) {
        return montarRecomendacao(
            "op-benchmark",
            "operacoes",
            "Sustentar liderança em taxa de ocupação",
            "Preservar o aproveitamento de assentos que posiciona a companhia como referência do mercado.",
            `líder em ocupação no período (${formatarPercentual(taxaComp)})`,
            "baixa",
            30
        );
    }

    return montarRecomendacao(
        "op-benchmark",
        "operacoes",
        "Disputar liderança de ocupação no setor",
        `Ajustes pontuais na oferta podem superar o índice atual de ${nomeBench}.`,
        `apenas ${formatarDecimalPtBr(gapPp, 1)} p.p. abaixo do benchmark`,
        "baixa",
        31
    );
}

function avaliarVolumeMedio(dados) {
    if (!dados || !(Number(dados.totalVoosCompanhia) > 0) || !(Number(dados.mediaMercado) > 0)) {
        return null;
    }

    let mediaComp = Number(dados.mediaCompanhia) || 0;
    let mediaMerc = Number(dados.mediaMercado) || 0;
    let desvioPct = ((mediaComp - mediaMerc) / mediaMerc) * 100;
    let mediaCompArred = Math.round(mediaComp);
    let mediaMercArred = Math.round(mediaMerc);

    if (desvioPct <= -20) {
        return montarRecomendacao(
            "op-volume-medio",
            "operacoes",
            "Readequar porte das aeronaves por voo",
            "Priorizar aeronaves menores ou consolidar partidas para elevar o embarque médio por decolagem.",
            `${mediaCompArred} pass./voo (${Math.round(Math.abs(desvioPct))}% abaixo do mercado)`,
            "alta",
            82
        );
    }

    if (desvioPct <= -8) {
        return montarRecomendacao(
            "op-volume-medio",
            "operacoes",
            "Consolidar volume de passageiros por decolagem",
            `Revisar horários de menor procura para aproximar o fluxo da média do setor (${mediaMercArred} pass./voo).`,
            `${mediaCompArred} pass./voo (${Math.round(Math.abs(desvioPct))}% abaixo do mercado)`,
            "media",
            58
        );
    }

    if (desvioPct >= 15) {
        return montarRecomendacao(
            "op-volume-medio",
            "operacoes",
            "Avaliar aeronaves de maior capacidade nos picos",
            "Volume médio por voo significativamente superior ao mercado indica espaço para aeronaves maiores.",
            `${mediaCompArred} pass./voo (${Math.round(desvioPct)}% acima do mercado)`,
            "media",
            62
        );
    }

    return montarRecomendacao(
        "op-volume-medio",
        "operacoes",
        "Manter dimensionamento médio por voo",
        "Fluxo de passageiros por decolagem está alinhado ao padrão operacional do mercado.",
        `média de ${mediaCompArred} pass./voo (mercado: ${mediaMercArred})`,
        "baixa",
        22
    );
}

function avaliarMesMaiorOcupacao(dados) {
    let mesesComp = dados && Array.isArray(dados.mesesCompanhia) ? dados.mesesCompanhia : [];
    if (mesesComp.length === 0) {
        return null;
    }

    let campeao = mesesComp[0];
    let mesNum = Number(campeao.mes);
    let mesNome = NOMES_MESES[mesNum - 1];
    if (!mesNome) {
        return null;
    }

    let mesLower = mesNome.toLowerCase();
    let taxaPico = Number(campeao.taxaOcupacao) || 0;

    let somaPass = 0;
    let somaAssentos = 0;
    for (let i = 0; i < mesesComp.length; i++) {
        somaPass += Number(mesesComp[i].totalPassageiros) || 0;
        somaAssentos += Number(mesesComp[i].totalAssentos) || 0;
    }
    let taxaMediaAnual = somaAssentos > 0 ? (somaPass / somaAssentos) * 100 : taxaPico;
    let acimaMediaPp = taxaPico - taxaMediaAnual;

    if (taxaPico >= 92) {
        return montarRecomendacao(
            "op-mes-maior-ocupacao",
            "operacoes",
            `Reforçar capacidade operacional para ${mesLower}`,
            "Programar assentos extras ou aeronaves maiores antes do pico para evitar perda de demanda.",
            `ocupação de pico de ${formatarPercentual(taxaPico)} em ${mesLower}`,
            "alta",
            84
        );
    }

    if (taxaPico >= 85 || acimaMediaPp >= 8) {
        return montarRecomendacao(
            "op-mes-maior-ocupacao",
            "operacoes",
            `Planejar escala extra de frota para ${mesLower}`,
            "Antecipar janelas de manutenção preventiva para garantir disponibilidade máxima no mês de pico.",
            `maior ocupação em ${mesLower} (${formatarPercentual(taxaPico)})`,
            "media",
            54
        );
    }

    return montarRecomendacao(
        "op-mes-maior-ocupacao",
        "operacoes",
        `Antecipar reforço de voos para ${mesLower}`,
        "Preparar capacidade extra antes do período histórico de maior ocupação da companhia.",
        `maior ocupação do período (${formatarPercentual(taxaPico)} em ${mesLower})`,
        "baixa",
        35
    );
}

// =============================================================
// Regras de Rotas (4 KPIs)
// =============================================================

function avaliarRotaMaiorIncidencia(dados) {
    let comp = dados && dados.suaCompanhia;
    let merc = dados && dados.mercado;
    if (!comp || !comp.rota || !(Number(comp.totalVoos) > 0)) {
        return null;
    }

    let pctComp = Number(comp.percentual) || 0;
    let pctMerc = merc && merc.percentual !== null ? Number(merc.percentual) : 0;
    let diffPp = pctComp - pctMerc;
    let mesmaRota = merc && merc.rota && merc.rota === comp.rota;

    if (pctComp >= 20 || diffPp >= 10) {
        return montarRecomendacao(
            "rot-maior-incidencia",
            "rotas",
            `Diversificar malha além de ${comp.rota}`,
            "Reduzir concentração excessiva em uma única rota distribuindo frequências em ligações secundárias.",
            `${comp.rota} concentra ${formatarPercentual(pctComp)} dos voos`,
            "alta",
            83
        );
    }

    if (merc && merc.rota && !mesmaRota) {
        return montarRecomendacao(
            "rot-maior-incidencia",
            "rotas",
            `Avaliar reforço na rota líder do setor (${merc.rota})`,
            `Sua maior frequência ocorre em ${comp.rota} (${formatarPercentual(pctComp)}), enquanto o mercado lidera em ${merc.rota}.`,
            `mercado concentra ${formatarPercentual(pctMerc)} dos voos em ${merc.rota}`,
            "media",
            63
        );
    }

    if (pctComp >= 10) {
        return montarRecomendacao(
            "rot-maior-incidencia",
            "rotas",
            `Monitorar oferta e concorrência em ${comp.rota}`,
            "Acompanhar desempenho da ligação de maior volume para calibrar horários de partida.",
            `maior incidência da malha (${formatarPercentual(pctComp)} dos voos)`,
            "media",
            52
        );
    }

    return montarRecomendacao(
        "rot-maior-incidencia",
        "rotas",
        `Preservar regularidade na rota ${comp.rota}`,
        "Participação da rota principal está equilibrada e alinhada à principal ligação do mercado.",
        `${formatarPercentual(pctComp)} dos voos na rota líder`,
        "baixa",
        28
    );
}

function avaliarAeroportoMenorProcura(dados) {
    let comp = dados && dados.suaCompanhia;
    if (!comp || !(Number(comp.quantidadeVoos) > 0) || (!comp.icao && !comp.nomeAeroporto)) {
        return null;
    }

    let aero = comp.iata || comp.icao || comp.nomeAeroporto;
    let taxaAero = comp.taxaOcupacao !== null && comp.taxaOcupacao !== undefined
        ? Number(comp.taxaOcupacao)
        : null;

    if (taxaAero !== null && taxaAero < 60) {
        return montarRecomendacao(
            "rot-menor-procura",
            "rotas",
            `Reduzir frequência em ${aero}`,
            "Reavaliar oferta e horários de partida diante da baixa ocupação no terminal de menor procura.",
            `menor procura com ocupação de ${formatarPercentual(taxaAero)}`,
            "alta",
            89
        );
    }

    if (taxaAero !== null && taxaAero < 75) {
        return montarRecomendacao(
            "rot-menor-procura",
            "rotas",
            `Revisar frequência para ${aero}`,
            "Reavaliar horários antes de manter ou expandir a oferta atual nesse aeroporto.",
            `menor procura na malha (${formatarPercentual(taxaAero)} de ocupação)`,
            "media",
            66
        );
    }

    let motivoTexto = taxaAero !== null
        ? `menor volume de embarques, mas ${formatarPercentual(taxaAero)} de ocupação`
        : `menor volume com ${Number(comp.totalPassageiros).toLocaleString("pt-BR")} passageiros`;

    return montarRecomendacao(
        "rot-menor-procura",
        "rotas",
        `Avaliar ajustes graduais em ${aero}`,
        "Apesar de ser o terminal com menor procura total, os voos mantêm aproveitamento saudável.",
        motivoTexto,
        "baixa",
        32
    );
}

function avaliarHubMaiorCirculacao(dados) {
    let comp = dados && dados.suaCompanhia;
    let merc = dados && dados.mercado;
    if (!comp || !(Number(comp.totalVoos) > 0) || (!comp.icao && !comp.nomeAeroporto)) {
        return null;
    }

    let hubComp = comp.iata || comp.icao || comp.nomeAeroporto;
    let hubMerc = merc ? (merc.iata || merc.icao || merc.nomeAeroporto) : null;
    let pctComp = Number(comp.percentual) || 0;
    let pctMerc = merc && merc.percentual !== null ? Number(merc.percentual) : 0;
    let diffPp = pctComp - pctMerc;

    if (pctComp >= 45 || diffPp >= 15) {
        return montarRecomendacao(
            "rot-hub-circulacao",
            "rotas",
            `Descentralizar operações do hub ${hubComp}`,
            "Distribuir conexões em terminais alternativos para reduzir risco de gargalos na malha.",
            `${formatarPercentual(pctComp)} de circulação concentrada em ${hubComp}`,
            "alta",
            81
        );
    }

    if (hubMerc && hubMerc !== hubComp && pctComp < 30) {
        return montarRecomendacao(
            "rot-hub-circulacao",
            "rotas",
            `Ampliar presença no hub líder (${hubMerc})`,
            `Seu principal centro de conexões é ${hubComp} (${formatarPercentual(pctComp)}), enquanto o setor concentra mais voos em ${hubMerc}.`,
            `mercado concentra ${formatarPercentual(pctMerc)} da circulação em ${hubMerc}`,
            "media",
            59
        );
    }

    if (pctComp >= 30 || diffPp >= 7) {
        return montarRecomendacao(
            "rot-hub-circulacao",
            "rotas",
            `Equilibrar conexões a partir do hub ${hubComp}`,
            "Avaliar abertura de rotas ponto a ponto para aliviar a concentração no hub principal.",
            `${hubComp} responde por ${formatarPercentual(pctComp)} dos voos`,
            "media",
            57
        );
    }

    return montarRecomendacao(
        "rot-hub-circulacao",
        "rotas",
        `Otimizar janelas de conexão em ${hubComp}`,
        "Participação do hub principal está equilibrada com o fluxo de circulação do mercado.",
        `${formatarPercentual(pctComp)} da circulação em ${hubComp}`,
        "baixa",
        26
    );
}

function avaliarMesMaiorProcuraRotas(dados) {
    let comp = dados && dados.suaCompanhia;
    let merc = dados && dados.mercado;
    if (!comp || !comp.mesNome || !(Number(comp.totalPassageiros) > 0)) {
        return null;
    }

    let mesCompLower = comp.mesNome.toLowerCase();
    let mesMercLower = merc && merc.mesNome ? merc.mesNome.toLowerCase() : null;
    let pctComp = Number(comp.percentual) || 0;
    let pctMerc = merc && merc.percentual !== null ? Number(merc.percentual) : 0;

    if (pctComp >= 16) {
        return montarRecomendacao(
            "rot-mes-maior-procura",
            "rotas",
            `Reforçar malha de rotas para ${mesCompLower}`,
            "Planejar assentos e frequências adicionais nas rotas principais para atender à alta concentração anual.",
            `${mesCompLower} concentra ${formatarPercentual(pctComp)} da procura`,
            "alta",
            80
        );
    }

    if (mesMercLower && mesMercLower !== mesCompLower) {
        return montarRecomendacao(
            "rot-mes-maior-procura",
            "rotas",
            `Explorar alta procura do setor em ${mesMercLower}`,
            `Sua maior procura ocorre em ${mesCompLower} (${formatarPercentual(pctComp)}), mas o pico do mercado é em ${mesMercLower}.`,
            `pico do mercado em ${mesMercLower} (${formatarPercentual(pctMerc)} dos embarques)`,
            "media",
            56
        );
    }

    if (pctComp >= 11) {
        return montarRecomendacao(
            "rot-mes-maior-procura",
            "rotas",
            `Ampliar oferta sazonal de rotas em ${mesCompLower}`,
            "Ajustar frequências turísticas e comerciais para capturar o pico de embarques do período.",
            `pico de procura em ${mesCompLower} (${formatarPercentual(pctComp)} do total)`,
            "media",
            55
        );
    }

    return montarRecomendacao(
        "rot-mes-maior-procura",
        "rotas",
        `Monitorar reservas para o pico de ${mesCompLower}`,
        "Acompanhar evolução da procura para identificar oportunidades pontuais de reforço na malha.",
        `maior procura em ${mesCompLower} (${formatarPercentual(pctComp)} dos embarques)`,
        "baixa",
        34
    );
}

// =============================================================
// Orquestração e filtro por permissão de dashboard
// =============================================================

function ordenarRecomendacoes(lista) {
    return lista.slice().sort(function (a, b) {
        let diffPrioridade = (PESO_PRIORIDADE[b.prioridade] || 0) - (PESO_PRIORIDADE[a.prioridade] || 0);
        if (diffPrioridade !== 0) {
            return diffPrioridade;
        }
        return (b.score || 0) - (a.score || 0);
    });
}

function gerarRecomendacoesOperacoes(idCompanhia, codigoJanela) {
    let chave = `${idCompanhia}:${codigoJanela}:operacoes`;
    return obterComCache(chave, function () {
        return Promise.all([
            kpiModel.obterTaxaOcupacaoMedia(idCompanhia, codigoJanela),
            kpiModel.obterBenchmarkOcupacao(idCompanhia, codigoJanela),
            kpiModel.obterVolumeMedioPassageiros(idCompanhia, codigoJanela),
            kpiModel.obterMesMaiorProcura(codigoJanela, idCompanhia)
        ]).then(function (resultados) {
            let itens = [
                avaliarOcupacaoMedia(resultados[0]),
                avaliarBenchmarkOcupacao(resultados[1]),
                avaliarVolumeMedio(resultados[2]),
                avaliarMesMaiorOcupacao(resultados[3])
            ].filter(Boolean);

            return ordenarRecomendacoes(itens);
        });
    });
}

function gerarRecomendacoesRotas(idCompanhia, codigoJanela) {
    let chave = `${idCompanhia}:${codigoJanela}:rotas`;
    return obterComCache(chave, function () {
        return Promise.all([
            kpiModel.obterRotaMaiorIncidencia(idCompanhia, codigoJanela),
            kpiModel.obterAeroportoMenorProcura(idCompanhia, codigoJanela),
            kpiModel.obterHubMaiorCirculacao(idCompanhia, codigoJanela),
            kpiModel.obterMesMaiorProcuraRotas(idCompanhia, codigoJanela)
        ]).then(function (resultados) {
            let itens = [
                avaliarRotaMaiorIncidencia(resultados[0]),
                avaliarAeroportoMenorProcura(resultados[1]),
                avaliarHubMaiorCirculacao(resultados[2]),
                avaliarMesMaiorProcuraRotas(resultados[3])
            ].filter(Boolean);

            return ordenarRecomendacoes(itens);
        });
    });
}

function resolverEscopoPermissao(origemQuery, idCargo, idCompanhia) {
    let origem = String(origemQuery || "todas").trim().toLowerCase();
    if (origem !== "operacoes" && origem !== "rotas" && origem !== "todas") {
        origem = "todas";
    }

    let querOperacoes = origem === "operacoes" || origem === "todas";
    let querRotas = origem === "rotas" || origem === "todas";

    if (!Number.isInteger(idCargo) || idCargo <= 0) {
        let permitidasSemCargo = [];
        if (querOperacoes) permitidasSemCargo.push("operacoes");
        if (querRotas) permitidasSemCargo.push("rotas");
        return Promise.resolve({
            incluirOperacoes: querOperacoes,
            incluirRotas: querRotas,
            origensPermitidas: permitidasSemCargo
        });
    }

    return permissaoModel.listarFuncionalidadesPorCargo(idCargo, idCompanhia)
        .then(function (linhas) {
            let nomes = (linhas || []).map(function (l) { return l.nomeFuncionalidade; });
            let podeOperacoes = temFuncionalidadeLista(nomes, "Visualizar Dashboard Operacoes");
            let podeRotas = temFuncionalidadeLista(nomes, "Visualizar Dashboard Rotas");

            let origensPermitidas = [];
            if (podeOperacoes) origensPermitidas.push("operacoes");
            if (podeRotas) origensPermitidas.push("rotas");

            return {
                incluirOperacoes: querOperacoes && podeOperacoes,
                incluirRotas: querRotas && podeRotas,
                origensPermitidas: origensPermitidas
            };
        });
}

function listarRecomendacoes(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let idCargo = req.query.idCargo !== undefined ? Number(req.query.idCargo) : 0;
    let janelaInfo = resolverJanela(req.query.janela);

    if (!Number.isInteger(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    resolverEscopoPermissao(req.query.origem, idCargo, idCompanhia)
        .then(function (escopo) {
            let promessas = [];
            if (escopo.incluirOperacoes) {
                promessas.push(gerarRecomendacoesOperacoes(idCompanhia, janelaInfo.codigo));
            }
            if (escopo.incluirRotas) {
                promessas.push(gerarRecomendacoesRotas(idCompanhia, janelaInfo.codigo));
            }

            if (promessas.length === 0) {
                return {
                    escopo: escopo,
                    recomendacoes: []
                };
            }

            return Promise.all(promessas).then(function (listas) {
                let combinadas = [];
                for (let i = 0; i < listas.length; i++) {
                    combinadas = combinadas.concat(listas[i]);
                }
                return {
                    escopo: escopo,
                    recomendacoes: ordenarRecomendacoes(combinadas)
                };
            });
        })
        .then(function (resultado) {
            res.json({
                sucesso: true,
                dados: {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    origensPermitidas: resultado.escopo.origensPermitidas,
                    mistas: resultado.escopo.incluirOperacoes && resultado.escopo.incluirRotas,
                    recomendacoes: resultado.recomendacoes
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao gerar recomendações:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar recomendações.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

module.exports = {
    listarRecomendacoes
};
