var graficosModel = require("../models/graficosModel");
var { resolverJanela } = require("../utils/janelaAnalise");

function buscarInformativoRotas(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);

    if (!Number.isInteger(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    let janelaInfo = resolverJanela(req.query.janela);

    graficosModel.obterInformativoRotas(idCompanhia, janelaInfo)
        .then(function (resultado) {
            let rotas = resultado.map(function (registro) {
                let totalPassageiros = Number(registro.totalPassageiros) || 0;
                let totalAssentos = Number(registro.totalAssentos) || 0;
                return {
                    rota: registro.rota,
                    nomeCompletoRota: registro.nomeCompletoRota,
                    quantidadeVoos: Number(registro.quantidadeVoos) || 0,
                    taxaOcupacao: totalAssentos > 0
                        ? (totalPassageiros / totalAssentos) * 100
                        : 0,
                    totalPassageiros: totalPassageiros,
                    totalAssentos: totalAssentos,
                    pertenceCompanhia: Number(registro.voosCompanhia) > 0
                };
            });

            let totalPassageiros = rotas.reduce(function (total, rota) {
                return total + rota.totalPassageiros;
            }, 0);
            let totalAssentos = rotas.reduce(function (total, rota) {
                return total + rota.totalAssentos;
            }, 0);
            let taxaOcupacaoMedia = totalAssentos > 0
                ? (totalPassageiros / totalAssentos) * 100
                : null;

            let rotasRanking = [];
            for (let i = 0; i < rotas.length; i++) {
                if (rotas[i].quantidadeVoos >= 5) {
                    rotasRanking.push(rotas[i]);
                }
            }
            if (rotasRanking.length === 0) {
                rotasRanking = rotas;
            }

            let ordenadas = rotasRanking.slice().sort(function (a, b) {
                return b.taxaOcupacao - a.taxaOcupacao || a.rota.localeCompare(b.rota);
            });

            let qtdMaiores = 5;
            if (ordenadas.length < 10) {
                qtdMaiores = Math.ceil(ordenadas.length / 2);
            }

            let rotasMaiorOcupacao = [];
            for (let i = 0; i < qtdMaiores && i < ordenadas.length; i++) {
                rotasMaiorOcupacao.push(ordenadas[i]);
            }

            let restantes = [];
            for (let i = qtdMaiores; i < ordenadas.length; i++) {
                restantes.push(ordenadas[i]);
            }
            restantes.sort(function (a, b) {
                return a.taxaOcupacao - b.taxaOcupacao || a.rota.localeCompare(b.rota);
            });

            let rotasMenorOcupacao = [];
            for (let i = 0; i < 5 && i < restantes.length; i++) {
                rotasMenorOcupacao.push(restantes[i]);
            }

            let totalRotasSubutilizadas = 0;
            let totalRotasGargaloDemanda = 0;
            for (let i = 0; i < rotasRanking.length; i++) {
                if (taxaOcupacaoMedia !== null && rotasRanking[i].taxaOcupacao < taxaOcupacaoMedia) {
                    totalRotasSubutilizadas++;
                }
                if (rotasRanking[i].taxaOcupacao <= 50) {
                    totalRotasGargaloDemanda++;
                }
            }

            res.json({
                sucesso: true,
                dados: {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    rotasMaiorOcupacao: rotasMaiorOcupacao,
                    rotasMenorOcupacao: rotasMenorOcupacao,
                    taxaOcupacaoMedia: taxaOcupacaoMedia,
                    totalRotasSubutilizadas: totalRotasSubutilizadas,
                    totalRotasGargaloDemanda: totalRotasGargaloDemanda
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar informativo de rotas:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar o informativo de rotas.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function buscarGraficosOperacoes(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);

    if (!Number.isInteger(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    let janelaInfo = resolverJanela(req.query.janela);

    Promise.all([
        graficosModel.obterPontosCapacidadeOcupacao(idCompanhia, janelaInfo),
        graficosModel.obterMediasMensaisProcura(idCompanhia, janelaInfo)
    ])
        .then(function (resultados) {
            let pontosMercado = [];
            let pontosCompanhia = [];

            resultados[0].forEach(function (registro) {
                let ponto = {
                    x: Number(registro.capacidade),
                    y: Number(registro.passageiros)
                };
                let voosMercado = Number(registro.voosMercado);
                let voosCompanhia = Number(registro.voosCompanhia);

                if (voosMercado > 0) {
                    pontosMercado.push({
                        x: ponto.x,
                        y: ponto.y,
                        quantidadeVoos: voosMercado
                    });
                }

                if (voosCompanhia > 0) {
                    pontosCompanhia.push({
                        x: ponto.x,
                        y: ponto.y,
                        quantidadeVoos: voosCompanhia
                    });
                }
            });

            let mediaPassageirosPorMes = new Array(12).fill(null);
            let mediaAssentosPorMes = new Array(12).fill(null);
            let voosPorMes = new Array(12).fill(0);

            resultados[1].forEach(function (registro) {
                let indiceMes = Number(registro.mes) - 1;
                if (indiceMes < 0 || indiceMes >= 12) {
                    return;
                }

                mediaPassageirosPorMes[indiceMes] = Number(registro.mediaPassageiros);
                mediaAssentosPorMes[indiceMes] = Number(registro.mediaAssentos);
                voosPorMes[indiceMes] = Number(registro.quantidadeVoos);
            });

            res.json({
                sucesso: true,
                dados: {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    dispersaoCapacidade: {
                        companhia: pontosCompanhia,
                        mercado: pontosMercado
                    },
                    procuraMensal: {
                        mediaPassageiros: mediaPassageirosPorMes,
                        mediaAssentos: mediaAssentosPorMes,
                        quantidadeVoos: voosPorMes
                    }
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar gráficos de operações:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar os gráficos de operações.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

function buscarGraficosRotas(req, res) {
    let idCompanhia = Number(req.params.idCompanhia);

    if (!Number.isInteger(idCompanhia) || idCompanhia <= 0) {
        return res.status(400).json({
            sucesso: false,
            mensagem: "ID da companhia inválido ou não informado."
        });
    }

    let janelaInfo = resolverJanela(req.query.janela);

    Promise.all([
        graficosModel.obterDemandaMensalPorTipo(idCompanhia, janelaInfo),
        graficosModel.obterDemandaHorarioPorTipo(idCompanhia, janelaInfo),
        graficosModel.obterDemandaPorRota(idCompanhia, janelaInfo)
    ])
        .then(function (resultados) {
            let comerciaisMes = new Array(12).fill(0);
            let turisticosMes = new Array(12).fill(0);

            resultados[0].forEach(function (registro) {
                let indiceMes = Number(registro.mes) - 1;
                if (indiceMes < 0 || indiceMes >= 12) {
                    return;
                }
                comerciaisMes[indiceMes] = Number(registro.passageirosComerciais) || 0;
                turisticosMes[indiceMes] = Number(registro.passageirosTuristicos) || 0;
            });

            let comerciaisHorario = new Array(6).fill(0);
            let turisticosHorario = new Array(6).fill(0);

            resultados[1].forEach(function (registro) {
                let faixa = Number(registro.faixaHorario);
                if (faixa < 0 || faixa >= 6) {
                    return;
                }
                comerciaisHorario[faixa] = Number(registro.passageirosComerciais) || 0;
                turisticosHorario[faixa] = Number(registro.passageirosTuristicos) || 0;
            });

            let rotas = resultados[2].map(function (registro) {
                return {
                    rota: registro.rota,
                    nomeCompletoRota: registro.nomeCompletoRota,
                    quantidadeVoos: Number(registro.quantidadeVoos) || 0,
                    totalPassageiros: Number(registro.totalPassageiros) || 0
                };
            });

            res.json({
                sucesso: true,
                dados: {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    demandaMensal: {
                        comerciais: comerciaisMes,
                        turisticos: turisticosMes
                    },
                    demandaHorario: {
                        comerciais: comerciaisHorario,
                        turisticos: turisticosHorario
                    },
                    demandaPorRota: rotas
                }
            });
        })
        .catch(function (erro) {
            console.error("Erro ao buscar gráficos de rotas:", erro);
            res.status(500).json({
                sucesso: false,
                mensagem: "Erro ao buscar os gráficos de rotas.",
                erro: erro.sqlMessage || erro.message || erro
            });
        });
}

module.exports = {
    buscarInformativoRotas,
    buscarGraficosOperacoes,
    buscarGraficosRotas
};
