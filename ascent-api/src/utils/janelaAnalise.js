const JANELAS_VALIDAS = {
    "1_ano": { anos: 1, texto: "1 ano" },
    "3_anos": { anos: 3, texto: "3 anos" },
    "5_anos": { anos: 5, texto: "5 anos" },
    "10_anos": { anos: 10, texto: "10 anos" },
    "todo_historico": { anos: null, texto: "Todo o histórico" }
};

function obterAnoAnteriorFechado() {
    return new Date().getFullYear() - 1;
}

function normalizarJanela(janela) {
    if (typeof janela === "string" && Object.prototype.hasOwnProperty.call(JANELAS_VALIDAS, janela.trim())) {
        return janela.trim();
    }
    return "1_ano";
}

function resolverJanela(janela) {
    let codigo = normalizarJanela(janela);
    let config = JANELAS_VALIDAS[codigo];
    let anoFim = obterAnoAnteriorFechado();

    if (!config.anos) {
        return {
            codigo: codigo,
            texto: config.texto,
            rotulo: "Todo o histórico",
            anoInicio: null,
            anoFim: null,
            inicio: null,
            fim: null,
            ehAnoUnico: false
        };
    }

    let anoInicio = anoFim - (config.anos - 1);
    let ehAnoUnico = config.anos === 1;

    return {
        codigo: codigo,
        texto: config.texto,
        rotulo: ehAnoUnico ? String(anoFim) : `${anoInicio}–${anoFim}`,
        anoInicio: anoInicio,
        anoFim: anoFim,
        inicio: `${anoInicio}-01-01`,
        fim: `${anoFim + 1}-01-01`,
        ehAnoUnico: ehAnoUnico
    };
}

function montarFiltroData(colunaData, janelaInfo) {
    if (!janelaInfo || !janelaInfo.inicio || !janelaInfo.fim) {
        return { clausula: "", params: [] };
    }
    return {
        clausula: `AND ${colunaData} >= ? AND ${colunaData} < ?`,
        params: [janelaInfo.inicio, janelaInfo.fim]
    };
}

const CONDICAO_VOO_PASSAGEIROS = "v.qtdPassageiros > 0 AND (v.tipoVoo IS NULL OR v.tipoVoo <> 6)";

module.exports = {
    JANELAS_VALIDAS,
    CONDICAO_VOO_PASSAGEIROS,
    obterAnoAnteriorFechado,
    normalizarJanela,
    resolverJanela,
    montarFiltroData
};
