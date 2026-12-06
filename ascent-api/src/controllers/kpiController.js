var kpiModel = require("../models/kpiModel");

function calcularTaxaExata(registro) {
    if (!registro) {
        return 0;
    }

    if (registro.totalAssentos !== undefined) {
        let totalAssentos = Number(registro.totalAssentos);
        let totalPassageiros = Number(registro.totalPassageiros);

        if (isNaN(totalAssentos) || totalAssentos <= 0 || isNaN(totalPassageiros)) {
            return 0;
        }

        return (totalPassageiros / totalAssentos) * 100;
    }

    let taxa = Number(registro.taxaOcupacao);
    if (isNaN(taxa)) {
        return 0;
    }

    return taxa;
}

function calcularTaxaArredondada(registro) {
    return Math.round(calcularTaxaExata(registro));
}

function buscarDadosKpiBenchmark(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let janela = req.query.janela;

    if (!Number.isInteger(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    kpiModel.obterBenchmarkOcupacao(idCompanhia, janela)
        .then(function (resultado) {
            let benchmarkRow = resultado.benchmark;
            let suaCompanhiaRow = resultado.suaCompanhia;

            let nomeBenchmark = benchmarkRow && benchmarkRow.nomeCompanhia
                ? benchmarkRow.nomeCompanhia
                : "Sem dados";

            let nomeSuaCompanhia = suaCompanhiaRow && suaCompanhiaRow.nomeCompanhia
                ? suaCompanhiaRow.nomeCompanhia
                : "Sua companhia";

            let taxaBenchmark = calcularTaxaArredondada(benchmarkRow);
            let taxaSuaCompanhia = calcularTaxaArredondada(suaCompanhiaRow);

            res.json({
                sucesso: true,
                dados: {
                    janela: resultado.janela,
                    anoReferencia: resultado.anoReferencia,
                    suaCompanhia: {
                        nome: nomeSuaCompanhia,
                        taxaOcupacao: taxaSuaCompanhia,
                        totalPassageiros: suaCompanhiaRow ? Number(suaCompanhiaRow.totalPassageiros) || 0 : 0,
                        totalAssentos: suaCompanhiaRow ? Number(suaCompanhiaRow.totalAssentos) || 0 : 0
                    },
                    benchmark: {
                        nome: nomeBenchmark,
                        taxaOcupacao: taxaBenchmark,
                        totalPassageiros: benchmarkRow ? Number(benchmarkRow.totalPassageiros) || 0 : 0,
                        totalAssentos: benchmarkRow ? Number(benchmarkRow.totalAssentos) || 0 : 0
                    }
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar benchmark de ocupação:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de benchmark.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function arredondarMedia(valor) {
    if (valor === null || valor === undefined) {
        return 0;
    }

    let numero = Number(valor);
    if (isNaN(numero)) {
        return 0;
    }

    return Math.round(numero);
}

function buscarDadosKpiVolumeMedio(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let janela = req.query.janela;

    if (isNaN(idCompanhia) || idCompanhia <= 0 ) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    kpiModel.obterVolumeMedioPassageiros(idCompanhia, janela)
        .then(function (resultado) {
            let mediaMercado = arredondarMedia(resultado.mediaMercado);
            let mediaCompanhia = arredondarMedia(resultado.mediaCompanhia);

            res.json({
                sucesso: true,
                dados: {
                    janela: resultado.janela,
                    anoReferencia: resultado.anoReferencia,
                    mediaMercado: mediaMercado,
                    mediaCompanhia: mediaCompanhia,
                    suaCompanhia: {
                        media: mediaCompanhia,
                        totalPassageiros: Number(resultado.totalPassageirosCompanhia) || 0,
                        totalVoos: Number(resultado.totalVoosCompanhia) || 0
                    },
                    mercado: {
                        media: mediaMercado,
                        totalPassageiros: Number(resultado.totalPassageirosMercado) || 0,
                        totalVoos: Number(resultado.totalVoosMercado) || 0
                    }
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar volume médio de passageiros:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de volume médio.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function montarItemMesOcupacao(meses, nomesMeses) {
    if (!meses || meses.length === 0) {
        return {
            mesNome: null,
            taxaOcupacao: null,
            totalPassageiros: 0,
            totalAssentos: 0
        };
    }

    let campeao = meses[0];
    let mesNumero = Number(campeao.mes);
    let mesNome = nomesMeses[mesNumero - 1] || null;
    let taxa = Number(calcularTaxaExata(campeao).toFixed(1));

    return {
        mesNome: mesNome,
        taxaOcupacao: taxa,
        totalPassageiros: Number(campeao.totalPassageiros) || 0,
        totalAssentos: Number(campeao.totalAssentos) || 0
    };
}

function buscarDadosKpiMesMaiorProcura(req, res) {
    let janela = req.query.janela;
    let idCompanhia = Number(req.params.idCompanhia || req.query.idCompanhia) || 0;
    let nomesMeses = [
        "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
        "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
    ];

    kpiModel.obterMesMaiorProcura(janela, idCompanhia)
        .then(function (resultado) {
            let anoAnalisado = resultado.anoAnalisado || null;
            let meses = resultado.meses || [];
            let mesesCompanhia = resultado.mesesCompanhia || [];
            let mesAnoAnterior = resultado.mesAnoAnterior || null;

            let itemCompanhia = montarItemMesOcupacao(mesesCompanhia, nomesMeses);
            let itemMercado = montarItemMesOcupacao(meses, nomesMeses);

            if (meses.length === 0) {
                return res.json({
                    sucesso: true,
                    dados: {
                        janela: resultado.janela,
                        anoAnalisado: anoAnalisado,
                        anoReferencia: anoAnalisado,
                        mesNome: "Sem dados",
                        taxaOcupacao: 0,
                        vsMedia: null,
                        vsAnoAnterior: null,
                        suaCompanhia: itemCompanhia,
                        mercado: itemMercado
                    }
                });
            }

            let mesCampeaoRow = meses[0];
            let mesNumero = Number(mesCampeaoRow.mes);
            let mesNome = nomesMeses[mesNumero - 1] || "Sem dados";
            let taxaMesCampeao = calcularTaxaExata(mesCampeaoRow);

            let somaPassageiros = 0;
            let somaAssentos = 0;
            for (let i = 0; i < meses.length; i++) {
                somaPassageiros += Number(meses[i].totalPassageiros) || 0;
                somaAssentos += Number(meses[i].totalAssentos) || 0;
            }

            let vsMedia = null;
            if (somaAssentos > 0) {
                let taxaMediaGeral = (somaPassageiros / somaAssentos) * 100;
                vsMedia = Number((taxaMesCampeao - taxaMediaGeral).toFixed(1));
            }

            let vsAnoAnterior = null;
            if (mesAnoAnterior) {
                let temAssentos = Number(mesAnoAnterior.totalAssentos) > 0;
                let temTaxa = mesAnoAnterior.totalAssentos === undefined
                    && mesAnoAnterior.taxaOcupacao !== null
                    && mesAnoAnterior.taxaOcupacao !== undefined
                    && !isNaN(Number(mesAnoAnterior.taxaOcupacao));

                if (temAssentos || temTaxa) {
                    let taxaAnoAnterior = calcularTaxaExata(mesAnoAnterior);
                    vsAnoAnterior = Number((taxaMesCampeao - taxaAnoAnterior).toFixed(1));
                }
            }

            res.json({
                sucesso: true,
                dados: {
                    janela: resultado.janela,
                    anoAnalisado: anoAnalisado,
                    anoReferencia: anoAnalisado,
                    mesNome: mesNome,
                    taxaOcupacao: Math.round(taxaMesCampeao),
                    vsMedia: vsMedia,
                    vsAnoAnterior: vsAnoAnterior,
                    suaCompanhia: itemCompanhia,
                    mercado: itemMercado
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar mês com maior procura:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de mês com maior procura.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function buscarDadosKpiOcupacaoMedia(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let janela = req.query.janela;

    if (isNaN(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    kpiModel.obterTaxaOcupacaoMedia(idCompanhia, janela)
        .then(function (resultado) {
            let suaCompanhiaRow = resultado.suaCompanhia;
            let nomeSuaCompanhia = suaCompanhiaRow && suaCompanhiaRow.nomeCompanhia
                ? suaCompanhiaRow.nomeCompanhia
                : "Sua companhia";

            let taxaMercado = resultado.taxaOcupacaoMercado !== null && resultado.taxaOcupacaoMercado !== undefined
                ? Math.round(Number(resultado.taxaOcupacaoMercado))
                : 0;

            let taxaCompanhia = suaCompanhiaRow && suaCompanhiaRow.taxaOcupacaoCompanhia !== null && suaCompanhiaRow.taxaOcupacaoCompanhia !== undefined
                ? Math.round(Number(suaCompanhiaRow.taxaOcupacaoCompanhia))
                : 0;

            res.json({
                sucesso: true,
                dados: {
                    janela: resultado.janela,
                    anoReferencia: resultado.anoReferencia,
                    suaCompanhia: {
                        nome: nomeSuaCompanhia,
                        taxaOcupacao: taxaCompanhia,
                        totalPassageiros: suaCompanhiaRow ? Number(suaCompanhiaRow.totalPassageiros) || 0 : 0,
                        totalAssentos: suaCompanhiaRow ? Number(suaCompanhiaRow.totalAssentos) || 0 : 0
                    },
                    mercado: {
                        nome: "Todas as companhias",
                        taxaOcupacao: taxaMercado,
                        totalPassageiros: Number(resultado.totalPassageirosMercado) || 0,
                        totalAssentos: Number(resultado.totalAssentosMercado) || 0
                    }
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar taxa de ocupação média:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de ocupação média.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function buscarDadosKpiRotaMaiorIncidencia(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let janela = req.query.janela;

    if (isNaN(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    kpiModel.obterRotaMaiorIncidencia(idCompanhia, janela)
        .then(function (resultado) {
            res.json({
                sucesso: true,
                dados: resultado
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar rota com maior incidência:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de rota com maior incidência.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function buscarDadosKpiAeroportoMenorProcura(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let janela = req.query.janela;

    if (isNaN(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    kpiModel.obterAeroportoMenorProcura(idCompanhia, janela)
        .then(function (resultado) {
            res.json({
                sucesso: true,
                dados: resultado
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar aeroporto com menor procura:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de aeroporto com maior baixa na procura.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function buscarDadosKpiHubMaiorCirculacao(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let janela = req.query.janela;

    if (isNaN(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    kpiModel.obterHubMaiorCirculacao(idCompanhia, janela)
        .then(function (resultado) {
            res.json({
                sucesso: true,
                dados: resultado
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar hub com maior circulação:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de hub com maior circulação.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function buscarDadosKpiMesMaiorProcuraRotas(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);
    let janela = req.query.janela;

    if (isNaN(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    kpiModel.obterMesMaiorProcuraRotas(idCompanhia, janela)
        .then(function (resultado) {
            res.json({
                sucesso: true,
                dados: resultado
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar mês com maior procura de voos:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar dados da KPI de mês com maior procura de voos.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

module.exports = {
    buscarDadosKpiBenchmark,
    buscarDadosKpiVolumeMedio,
    buscarDadosKpiMesMaiorProcura,
    buscarDadosKpiOcupacaoMedia,
    buscarDadosKpiRotaMaiorIncidencia,
    buscarDadosKpiAeroportoMenorProcura,
    buscarDadosKpiHubMaiorCirculacao,
    buscarDadosKpiMesMaiorProcuraRotas
};
