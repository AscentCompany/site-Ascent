var database = require("../../database/config");
var { resolverJanela, montarFiltroData, CONDICAO_VOO_PASSAGEIROS } = require("../utils/janelaAnalise");

const TTL_CACHE_KPI_MS = 15 * 60 * 1000;
let cacheKpis = new Map();

function executarComCacheKpi(chave, carregarFn) {
    let agora = Date.now();
    let registro = cacheKpis.get(chave);

    if (registro) {
        if (registro.promessa) {
            return registro.promessa;
        }
        if (agora < registro.expiraEm) {
            return Promise.resolve(registro.dados);
        }
    }

    let promessa = Promise.resolve()
        .then(carregarFn)
        .then(function (dados) {
            cacheKpis.set(chave, {
                dados: dados,
                expiraEm: Date.now() + TTL_CACHE_KPI_MS,
                promessa: null
            });
            return dados;
        })
        .catch(function (erro) {
            cacheKpis.delete(chave);
            throw erro;
        });

    cacheKpis.set(chave, {
        dados: null,
        expiraEm: 0,
        promessa: promessa
    });

    return promessa;
}

// Resumo único de ocupação agrupado por companhia na janela:
// alimenta simultaneamente Benchmark, Taxa de Ocupação Média e Recomendações com 1 só query.
function obterResumoOcupacaoPorCompanhia(janelaInfo) {
    let filtro = montarFiltroData("ad.dia", janelaInfo);
    let chave = `resumoOcupacao:${janelaInfo.codigo}`;

    return executarComCacheKpi(chave, function () {
        let sql = `
            SELECT
                c.idCompanhia,
                c.nomeCompanhia,
                COALESCE(voos.totalPassageiros, 0) AS totalPassageiros,
                COALESCE(voos.totalAssentos, 0) AS totalAssentos,
                (voos.totalPassageiros / NULLIF(voos.totalAssentos, 0)) * 100 AS taxaOcupacao
            FROM companhia c
            LEFT JOIN (
                SELECT
                    v.fkCompanhia,
                    SUM(v.qtdPassageiros) AS totalPassageiros,
                    SUM(av.numAssentos) AS totalAssentos
                FROM aeroportoDirecao ad
                STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
                STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
                WHERE ad.direcao = 'Partida'
                  ${filtro.clausula}
                  AND ${CONDICAO_VOO_PASSAGEIROS}
                  AND av.numAssentos > 0
                GROUP BY v.fkCompanhia
            ) voos ON voos.fkCompanhia = c.idCompanhia;
        `;

        return database.executar(sql, [...filtro.params], { logResultados: false });
    });
}

function obterBenchmarkOcupacao(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);

    return obterResumoOcupacaoPorCompanhia(janelaInfo).then(function (linhas) {
        let benchmark = null;
        let suaCompanhia = null;

        for (let i = 0; i < linhas.length; i++) {
            let item = linhas[i];
            if (Number(item.idCompanhia) === id) {
                suaCompanhia = {
                    idCompanhia: item.idCompanhia,
                    nomeCompanhia: item.nomeCompanhia,
                    totalPassageiros: Number(item.totalPassageiros) || 0,
                    totalAssentos: Number(item.totalAssentos) || 0,
                    taxaOcupacao: item.taxaOcupacao !== null && item.taxaOcupacao !== undefined
                        ? Number(item.taxaOcupacao)
                        : null
                };
            }

            if (Number(item.totalAssentos) > 0 && item.taxaOcupacao !== null && item.taxaOcupacao !== undefined) {
                if (!benchmark || Number(item.taxaOcupacao) > Number(benchmark.taxaOcupacao)) {
                    benchmark = {
                        idCompanhia: item.idCompanhia,
                        nomeCompanhia: item.nomeCompanhia,
                        totalPassageiros: Number(item.totalPassageiros) || 0,
                        totalAssentos: Number(item.totalAssentos) || 0,
                        taxaOcupacao: Number(item.taxaOcupacao)
                    };
                }
            }
        }

        return {
            janela: janelaInfo.codigo,
            anoReferencia: janelaInfo.rotulo,
            benchmark: benchmark,
            suaCompanhia: suaCompanhia
        };
    });
}

function obterTaxaOcupacaoMedia(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0 || id % 1 !== 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);

    return obterResumoOcupacaoPorCompanhia(janelaInfo).then(function (linhas) {
        let totalPassageirosMercado = 0;
        let totalAssentosMercado = 0;
        let suaCompanhia = null;

        for (let i = 0; i < linhas.length; i++) {
            let item = linhas[i];
            totalPassageirosMercado += Number(item.totalPassageiros) || 0;
            totalAssentosMercado += Number(item.totalAssentos) || 0;

            if (Number(item.idCompanhia) === id) {
                let taxaComp = item.taxaOcupacao !== null && item.taxaOcupacao !== undefined
                    ? Number(item.taxaOcupacao)
                    : null;
                suaCompanhia = {
                    idCompanhia: item.idCompanhia,
                    nomeCompanhia: item.nomeCompanhia,
                    totalPassageiros: Number(item.totalPassageiros) || 0,
                    totalAssentos: Number(item.totalAssentos) || 0,
                    taxaOcupacao: taxaComp,
                    taxaOcupacaoCompanhia: taxaComp
                };
            }
        }

        let taxaOcupacaoMercado = totalAssentosMercado > 0
            ? (totalPassageirosMercado / totalAssentosMercado) * 100
            : null;

        return {
            janela: janelaInfo.codigo,
            anoReferencia: janelaInfo.rotulo,
            taxaOcupacaoMercado: taxaOcupacaoMercado,
            totalPassageirosMercado: totalPassageirosMercado,
            totalAssentosMercado: totalAssentosMercado,
            suaCompanhia: suaCompanhia
        };
    });
}

function obterVolumeMedioPassageiros(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0 || id % 1 !== 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);
    let chave = `volumeMedio:${id}:${janelaInfo.codigo}`;

    return executarComCacheKpi(chave, function () {
        let sql = `
            SELECT
                AVG(v.qtdPassageiros) AS mediaMercado,
                COALESCE(SUM(v.qtdPassageiros), 0) AS totalPassageirosMercado,
                COUNT(*) AS totalVoosMercado,
                AVG(CASE WHEN v.fkCompanhia = ? THEN v.qtdPassageiros ELSE NULL END) AS mediaCompanhia,
                COALESCE(SUM(CASE WHEN v.fkCompanhia = ? THEN v.qtdPassageiros ELSE 0 END), 0) AS totalPassageirosCompanhia,
                COALESCE(SUM(CASE WHEN v.fkCompanhia = ? THEN 1 ELSE 0 END), 0) AS totalVoosCompanhia
            FROM aeroportoDirecao ad
            STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
            WHERE ad.direcao = 'Partida'
              ${filtro.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS};
        `;

        return database.executar(sql, [id, id, id, ...filtro.params], { logResultados: false })
            .then(function (resultado) {
                let row = resultado.length > 0 ? resultado[0] : {};
                return {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    mediaMercado: row.mediaMercado !== undefined ? row.mediaMercado : null,
                    mediaCompanhia: row.mediaCompanhia !== undefined ? row.mediaCompanhia : null,
                    totalPassageirosMercado: Number(row.totalPassageirosMercado) || 0,
                    totalVoosMercado: Number(row.totalVoosMercado) || 0,
                    totalPassageirosCompanhia: Number(row.totalPassageirosCompanhia) || 0,
                    totalVoosCompanhia: Number(row.totalVoosCompanhia) || 0
                };
            });
    });
}

function obterMesMaiorProcura(janela, idCompanhia) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0 || id % 1 !== 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);
    let chave = `mesMaiorOcupacao:${id}:${janelaInfo.codigo}`;

    return executarComCacheKpi(chave, function () {
        let sqlUnificado = `
            SELECT
                MONTH(ad.dia) AS mes,
                SUM(v.qtdPassageiros) AS passMercado,
                SUM(av.numAssentos) AS assentosMercado,
                SUM(CASE WHEN v.fkCompanhia = ? THEN v.qtdPassageiros ELSE 0 END) AS passCompanhia,
                SUM(CASE WHEN v.fkCompanhia = ? THEN av.numAssentos ELSE 0 END) AS assentosCompanhia
            FROM aeroportoDirecao ad
            STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
            STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
            WHERE ad.direcao = 'Partida'
              ${filtro.clausula}
              AND ad.dia IS NOT NULL
              AND ${CONDICAO_VOO_PASSAGEIROS}
              AND av.numAssentos > 0
            GROUP BY MONTH(ad.dia);
        `;

        let resposta = {
            janela: janelaInfo.codigo,
            anoAnalisado: janelaInfo.rotulo,
            anoReferencia: janelaInfo.rotulo,
            meses: [],
            mesesCompanhia: [],
            mesAnoAnterior: null
        };

        return database.executar(sqlUnificado, [id, id, ...filtro.params], { logResultados: false })
            .then(function (linhas) {
                let mesesMercado = [];
                let mesesComp = [];

                for (let i = 0; i < linhas.length; i++) {
                    let r = linhas[i];
                    let mesNum = Number(r.mes);
                    let passMerc = Number(r.passMercado) || 0;
                    let assMerc = Number(r.assentosMercado) || 0;

                    if (assMerc > 0) {
                        mesesMercado.push({
                            mes: mesNum,
                            totalPassageiros: passMerc,
                            totalAssentos: assMerc,
                            taxaOcupacao: (passMerc / assMerc) * 100
                        });
                    }

                    if (id > 0) {
                        let passComp = Number(r.passCompanhia) || 0;
                        let assComp = Number(r.assentosCompanhia) || 0;
                        if (assComp > 0) {
                            mesesComp.push({
                                mes: mesNum,
                                totalPassageiros: passComp,
                                totalAssentos: assComp,
                                taxaOcupacao: (passComp / assComp) * 100
                            });
                        }
                    }
                }

                mesesMercado.sort(function (a, b) { return b.taxaOcupacao - a.taxaOcupacao; });
                mesesComp.sort(function (a, b) { return b.taxaOcupacao - a.taxaOcupacao; });

                resposta.meses = mesesMercado;
                resposta.mesesCompanhia = mesesComp;

                if (mesesMercado.length === 0 || !janelaInfo.ehAnoUnico) {
                    return [];
                }

                let mesCampeao = Number(mesesMercado[0].mes);
                if (isNaN(mesCampeao) || mesCampeao < 1 || mesCampeao > 12) {
                    return [];
                }

                let anoAnterior = janelaInfo.anoFim - 1;
                let mesFormatado = String(mesCampeao).padStart(2, "0");
                let dataMesAnterior = `${anoAnterior}-${mesFormatado}-01`;

                let sqlMesAnoAnterior = `
                    SELECT
                        YEAR(ad.dia) AS ano,
                        SUM(v.qtdPassageiros) AS totalPassageiros,
                        SUM(av.numAssentos) AS totalAssentos,
                        (SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0)) * 100 AS taxaOcupacao
                    FROM aeroportoDirecao ad
                    STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
                    STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
                    WHERE ad.direcao = 'Partida'
                      AND ad.dia >= ?
                      AND ad.dia < DATE_ADD(?, INTERVAL 1 MONTH)
                      AND ad.dia IS NOT NULL
                      AND ${CONDICAO_VOO_PASSAGEIROS}
                      AND av.numAssentos > 0
                    GROUP BY YEAR(ad.dia);
                `;

                return database.executar(sqlMesAnoAnterior, [dataMesAnterior, dataMesAnterior], { logResultados: false });
            })
            .then(function (resultadoAnoAnterior) {
                if (resultadoAnoAnterior.length > 0) {
                    resposta.mesAnoAnterior = resultadoAnoAnterior[0];
                }
                return resposta;
            });
    });
}

function montarRotaIncidenciaItem(rotaRow, totalVoos) {
    if (!rotaRow || totalVoos <= 0) {
        return {
            rota: null,
            nomeCompletoRota: null,
            quantidadeVoos: 0,
            totalVoos: totalVoos || 0,
            percentual: null
        };
    }

    let voosRota = Number(rotaRow.quantidadeVoos) || 0;
    let percentual = Number(((voosRota / totalVoos) * 100).toFixed(1));
    let codigoOrigem = rotaRow.iataOrigem || rotaRow.icaoOrigem || rotaRow.nomeOrigem;
    let codigoDestino = rotaRow.iataDestino || rotaRow.icaoDestino || rotaRow.nomeDestino;

    return {
        rota: `${codigoOrigem} - ${codigoDestino}`,
        nomeCompletoRota: `${rotaRow.nomeOrigem} - ${rotaRow.nomeDestino}`,
        quantidadeVoos: voosRota,
        totalVoos: totalVoos,
        percentual: percentual
    };
}

function enriquecerRotaComAeroportos(melhorRota, mapaAeroportos) {
    if (!melhorRota) {
        return null;
    }
    let orig = mapaAeroportos[melhorRota.idOrigem] || { nome: `Aeroporto ${melhorRota.idOrigem}` };
    let dest = mapaAeroportos[melhorRota.idDestino] || { nome: `Aeroporto ${melhorRota.idDestino}` };

    return {
        idOrigem: melhorRota.idOrigem,
        idDestino: melhorRota.idDestino,
        iataOrigem: orig.iata || null,
        iataDestino: dest.iata || null,
        icaoOrigem: orig.icao || null,
        icaoDestino: dest.icao || null,
        nomeOrigem: orig.nome,
        nomeDestino: dest.nome,
        quantidadeVoos: melhorRota.quantidadeVoos,
        totalPassageiros: melhorRota.totalPassageiros
    };
}

function obterRotaMaiorIncidencia(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0) id = 0;

    let janelaInfo = resolverJanela(janela);
    let filtroPartida = montarFiltroData("partida.dia", janelaInfo);
    let chave = `rotaMaiorIncidencia:${id}:${janelaInfo.codigo}`;

    return executarComCacheKpi(chave, function () {
        let sqlRotas = `
            SELECT
                partida.fkAeroporto AS idOrigem,
                chegada.fkAeroporto AS idDestino,
                COUNT(*) AS voosMercado,
                SUM(v.qtdPassageiros) AS passMercado,
                SUM(CASE WHEN v.fkCompanhia = ? THEN 1 ELSE 0 END) AS voosCompanhia,
                SUM(CASE WHEN v.fkCompanhia = ? THEN v.qtdPassageiros ELSE 0 END) AS passCompanhia
            FROM aeroportoDirecao partida
            STRAIGHT_JOIN voo v ON v.idVoo = partida.fkVoo
            STRAIGHT_JOIN aeroportoDirecao chegada
                ON chegada.fkVoo = v.idVoo AND chegada.direcao = 'Destino'
            WHERE partida.direcao = 'Partida'
              ${filtroPartida.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS}
            GROUP BY partida.fkAeroporto, chegada.fkAeroporto;
        `;

        return database.executar(sqlRotas, [id, id, ...filtroPartida.params], { logResultados: false })
            .then(function (linhas) {
                let totalMerc = 0;
                let totalComp = 0;
                let melhorMerc = null;
                let melhorComp = null;

                for (let i = 0; i < linhas.length; i++) {
                    let r = linhas[i];
                    let vMerc = Number(r.voosMercado) || 0;
                    let pMerc = Number(r.passMercado) || 0;
                    let vComp = Number(r.voosCompanhia) || 0;
                    let pComp = Number(r.passCompanhia) || 0;

                    totalMerc += vMerc;
                    totalComp += vComp;

                    if (vMerc > 0) {
                        if (
                            !melhorMerc ||
                            vMerc > melhorMerc.quantidadeVoos ||
                            (vMerc === melhorMerc.quantidadeVoos && pMerc > melhorMerc.totalPassageiros)
                        ) {
                            melhorMerc = {
                                idOrigem: Number(r.idOrigem),
                                idDestino: Number(r.idDestino),
                                quantidadeVoos: vMerc,
                                totalPassageiros: pMerc
                            };
                        }
                    }

                    if (id > 0 && vComp > 0) {
                        if (
                            !melhorComp ||
                            vComp > melhorComp.quantidadeVoos ||
                            (vComp === melhorComp.quantidadeVoos && pComp > melhorComp.totalPassageiros)
                        ) {
                            melhorComp = {
                                idOrigem: Number(r.idOrigem),
                                idDestino: Number(r.idDestino),
                                quantidadeVoos: vComp,
                                totalPassageiros: pComp
                            };
                        }
                    }
                }

                let idsAeroportos = [];
                if (melhorMerc) {
                    idsAeroportos.push(melhorMerc.idOrigem, melhorMerc.idDestino);
                }
                if (melhorComp) {
                    idsAeroportos.push(melhorComp.idOrigem, melhorComp.idDestino);
                }
                idsAeroportos = Array.from(new Set(idsAeroportos));

                if (idsAeroportos.length === 0) {
                    return {
                        janela: janelaInfo.codigo,
                        anoReferencia: janelaInfo.rotulo,
                        suaCompanhia: montarRotaIncidenciaItem(null, totalComp),
                        mercado: montarRotaIncidenciaItem(null, totalMerc)
                    };
                }

                let placeholders = idsAeroportos.map(function () { return "?"; }).join(", ");
                let sqlAeroportos = `
                    SELECT
                        idAeroporto,
                        NULLIF(TRIM(iata), '') AS iata,
                        NULLIF(TRIM(icao), '') AS icao,
                        COALESCE(NULLIF(TRIM(nomeAeroporto), ''), NULLIF(TRIM(municipio), ''), CONCAT('Aeroporto ', idAeroporto)) AS nome
                    FROM aeroporto
                    WHERE idAeroporto IN (${placeholders});
                `;

                return database.executar(sqlAeroportos, idsAeroportos, { logResultados: false })
                    .then(function (aeroportos) {
                        let mapa = Object.create(null);
                        for (let j = 0; j < aeroportos.length; j++) {
                            let a = aeroportos[j];
                            mapa[Number(a.idAeroporto)] = a;
                        }

                        return {
                            janela: janelaInfo.codigo,
                            anoReferencia: janelaInfo.rotulo,
                            suaCompanhia: montarRotaIncidenciaItem(enriquecerRotaComAeroportos(melhorComp, mapa), totalComp),
                            mercado: montarRotaIncidenciaItem(enriquecerRotaComAeroportos(melhorMerc, mapa), totalMerc)
                        };
                    });
            });
    });
}

function montarAeroportoMenorProcuraItem(row) {
    if (!row) {
        return {
            icao: null,
            nomeAeroporto: null,
            totalPassageiros: null,
            totalAssentos: 0,
            quantidadeVoos: 0,
            taxaOcupacao: null
        };
    }

    let totalPass = Number(row.totalPassageiros) || 0;
    let totalAssentos = Number(row.totalAssentos) || 0;
    let taxaOcupacao = totalAssentos > 0
        ? Number(((totalPass / totalAssentos) * 100).toFixed(1))
        : null;
    let codigo = row.iata || row.icao || row.nomeAeroporto;

    return {
        icao: codigo,
        iata: codigo,
        nomeAeroporto: row.nomeAeroporto,
        totalPassageiros: totalPass,
        totalAssentos: totalAssentos,
        quantidadeVoos: Number(row.quantidadeVoos) || 0,
        taxaOcupacao: taxaOcupacao
    };
}

function obterAeroportoMenorProcura(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0) id = 0;

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);
    let chave = `aeroportoMenorProcura:${id}:${janelaInfo.codigo}`;

    return executarComCacheKpi(chave, function () {
        let sqlUnificado = `
            SELECT
                agrupado.idAeroporto,
                NULLIF(TRIM(a.iata), '') AS iata,
                NULLIF(TRIM(a.icao), '') AS icao,
                COALESCE(NULLIF(TRIM(a.nomeAeroporto), ''), NULLIF(TRIM(a.municipio), ''), CONCAT('Aeroporto ', a.idAeroporto)) AS nomeAeroporto,
                agrupado.voosMercado,
                agrupado.passMercado,
                agrupado.assentosMercado,
                agrupado.voosCompanhia,
                agrupado.passCompanhia,
                agrupado.assentosCompanhia
            FROM (
                SELECT
                    ad.fkAeroporto AS idAeroporto,
                    COUNT(*) AS voosMercado,
                    SUM(v.qtdPassageiros) AS passMercado,
                    SUM(av.numAssentos) AS assentosMercado,
                    SUM(CASE WHEN v.fkCompanhia = ? THEN 1 ELSE 0 END) AS voosCompanhia,
                    SUM(CASE WHEN v.fkCompanhia = ? THEN v.qtdPassageiros ELSE 0 END) AS passCompanhia,
                    SUM(CASE WHEN v.fkCompanhia = ? THEN av.numAssentos ELSE 0 END) AS assentosCompanhia
                FROM aeroportoDirecao ad
                STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
                STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
                WHERE ad.direcao = 'Partida'
                  ${filtro.clausula}
                  AND ${CONDICAO_VOO_PASSAGEIROS}
                  AND av.numAssentos > 0
                GROUP BY ad.fkAeroporto
            ) agrupado
            JOIN aeroporto a ON a.idAeroporto = agrupado.idAeroporto;
        `;

        return database.executar(sqlUnificado, [id, id, id, ...filtro.params], { logResultados: false })
            .then(function (linhas) {
                let menorMerc = null;
                let menorComp = null;

                for (let i = 0; i < linhas.length; i++) {
                    let r = linhas[i];
                    let vMerc = Number(r.voosMercado) || 0;
                    let pMerc = Number(r.passMercado) || 0;

                    if (vMerc > 0) {
                        if (
                            !menorMerc ||
                            pMerc < menorMerc.totalPassageiros ||
                            (pMerc === menorMerc.totalPassageiros && vMerc < menorMerc.quantidadeVoos)
                        ) {
                            menorMerc = {
                                iata: r.iata,
                                icao: r.icao,
                                nomeAeroporto: r.nomeAeroporto,
                                quantidadeVoos: vMerc,
                                totalPassageiros: pMerc,
                                totalAssentos: Number(r.assentosMercado) || 0
                            };
                        }
                    }

                    if (id > 0) {
                        let vComp = Number(r.voosCompanhia) || 0;
                        let pComp = Number(r.passCompanhia) || 0;
                        if (vComp > 0) {
                            if (
                                !menorComp ||
                                pComp < menorComp.totalPassageiros ||
                                (pComp === menorComp.totalPassageiros && vComp < menorComp.quantidadeVoos)
                            ) {
                                menorComp = {
                                    iata: r.iata,
                                    icao: r.icao,
                                    nomeAeroporto: r.nomeAeroporto,
                                    quantidadeVoos: vComp,
                                    totalPassageiros: pComp,
                                    totalAssentos: Number(r.assentosCompanhia) || 0
                                };
                            }
                        }
                    }
                }

                return {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    suaCompanhia: montarAeroportoMenorProcuraItem(menorComp),
                    mercado: montarAeroportoMenorProcuraItem(menorMerc)
                };
            });
    });
}

function montarHubCirculacaoItem(hubRow, totalVoos) {
    if (!hubRow || totalVoos <= 0) {
        return {
            icao: null,
            iata: null,
            nomeAeroporto: null,
            voosNoAeroporto: 0,
            totalVoos: totalVoos || 0,
            percentual: null
        };
    }

    let voosHub = Number(hubRow.voosNoAeroporto) || 0;
    let percentualBruto = (voosHub / totalVoos) * 100;
    let percentual = percentualBruto >= 10
        ? Math.round(percentualBruto)
        : Number(percentualBruto.toFixed(1));
    let codigo = hubRow.iata || hubRow.icao || hubRow.nomeAeroporto;

    return {
        icao: codigo,
        iata: codigo,
        nomeAeroporto: hubRow.nomeAeroporto,
        voosNoAeroporto: voosHub,
        totalVoos: totalVoos,
        percentual: percentual
    };
}

function obterHubMaiorCirculacao(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0) id = 0;

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);
    let chave = `hubMaiorCirculacao:${id}:${janelaInfo.codigo}`;

    return executarComCacheKpi(chave, function () {
        // Como PRIMARY KEY de aeroportoDirecao é (fkAeroporto, fkVoo),
        // cada voo aparece no máximo 1 vez por aeroporto — dispensa COUNT(DISTINCT).
        let sqlUnificado = `
            SELECT
                agrupado.idAeroporto,
                NULLIF(TRIM(a.iata), '') AS iata,
                NULLIF(TRIM(a.icao), '') AS icao,
                COALESCE(NULLIF(TRIM(a.nomeAeroporto), ''), NULLIF(TRIM(a.municipio), ''), CONCAT('Aeroporto ', a.idAeroporto)) AS nomeAeroporto,
                agrupado.voosMercado,
                agrupado.partidasMercado,
                agrupado.voosCompanhia,
                agrupado.partidasCompanhia
            FROM (
                SELECT
                    ad.fkAeroporto AS idAeroporto,
                    COUNT(*) AS voosMercado,
                    SUM(CASE WHEN ad.direcao = 'Partida' THEN 1 ELSE 0 END) AS partidasMercado,
                    SUM(CASE WHEN v.fkCompanhia = ? THEN 1 ELSE 0 END) AS voosCompanhia,
                    SUM(CASE WHEN v.fkCompanhia = ? AND ad.direcao = 'Partida' THEN 1 ELSE 0 END) AS partidasCompanhia
                FROM aeroportoDirecao ad
                STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
                WHERE ${CONDICAO_VOO_PASSAGEIROS}
                  ${filtro.clausula}
                GROUP BY ad.fkAeroporto
            ) agrupado
            JOIN aeroporto a ON a.idAeroporto = agrupado.idAeroporto;
        `;

        return database.executar(sqlUnificado, [id, id, ...filtro.params], { logResultados: false })
            .then(function (linhas) {
                let totalMerc = 0;
                let totalComp = 0;
                let hubMercRow = null;
                let hubCompRow = null;

                for (let i = 0; i < linhas.length; i++) {
                    let r = linhas[i];
                    let vMerc = Number(r.voosMercado) || 0;
                    let vComp = Number(r.voosCompanhia) || 0;

                    totalMerc += Number(r.partidasMercado) || 0;
                    totalComp += Number(r.partidasCompanhia) || 0;

                    if (vMerc > 0 && (!hubMercRow || vMerc > hubMercRow.voosNoAeroporto)) {
                        hubMercRow = {
                            iata: r.iata,
                            icao: r.icao,
                            nomeAeroporto: r.nomeAeroporto,
                            voosNoAeroporto: vMerc
                        };
                    }

                    if (id > 0 && vComp > 0 && (!hubCompRow || vComp > hubCompRow.voosNoAeroporto)) {
                        hubCompRow = {
                            iata: r.iata,
                            icao: r.icao,
                            nomeAeroporto: r.nomeAeroporto,
                            voosNoAeroporto: vComp
                        };
                    }
                }

                if (hubMercRow && totalMerc < hubMercRow.voosNoAeroporto) {
                    totalMerc = hubMercRow.voosNoAeroporto;
                }
                if (hubCompRow && totalComp < hubCompRow.voosNoAeroporto) {
                    totalComp = hubCompRow.voosNoAeroporto;
                }

                return {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    suaCompanhia: montarHubCirculacaoItem(hubCompRow, totalComp),
                    mercado: montarHubCirculacaoItem(hubMercRow, totalMerc)
                };
            });
    });
}

function montarMesProcuraRotasItem(meses, nomesMeses) {
    if (!meses || meses.length === 0) {
        return {
            mesNome: null,
            mesNumero: null,
            passageirosMes: 0,
            totalPassageiros: 0,
            percentual: null
        };
    }

    let mesCampeao = meses[0];
    let mesNum = Number(mesCampeao.mes);
    let mesNome = nomesMeses[mesNum - 1] || null;
    let passCampeao = Number(mesCampeao.totalPassageiros) || 0;

    let totalPass = 0;
    for (let i = 0; i < meses.length; i++) {
        totalPass += Number(meses[i].totalPassageiros) || 0;
    }

    let percentual = totalPass > 0
        ? Number(((passCampeao / totalPass) * 100).toFixed(1))
        : null;

    return {
        mesNome: mesNome,
        mesNumero: mesNum,
        passageirosMes: passCampeao,
        totalPassageiros: totalPass,
        percentual: percentual
    };
}

function obterMesMaiorProcuraRotas(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0) id = 0;

    let nomesMeses = [
        "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
        "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
    ];

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);
    let chave = `mesMaiorProcuraRotas:${id}:${janelaInfo.codigo}`;

    return executarComCacheKpi(chave, function () {
        let sqlUnificado = `
            SELECT
                MONTH(ad.dia) AS mes,
                COUNT(*) AS voosMercado,
                SUM(v.qtdPassageiros) AS passMercado,
                SUM(CASE WHEN v.fkCompanhia = ? THEN 1 ELSE 0 END) AS voosCompanhia,
                SUM(CASE WHEN v.fkCompanhia = ? THEN v.qtdPassageiros ELSE 0 END) AS passCompanhia
            FROM aeroportoDirecao ad
            STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
            WHERE ad.direcao = 'Partida'
              ${filtro.clausula}
              AND ad.dia IS NOT NULL
              AND ${CONDICAO_VOO_PASSAGEIROS}
            GROUP BY MONTH(ad.dia);
        `;

        return database.executar(sqlUnificado, [id, id, ...filtro.params], { logResultados: false })
            .then(function (linhas) {
                let mesesMerc = [];
                let mesesComp = [];

                for (let i = 0; i < linhas.length; i++) {
                    let r = linhas[i];
                    let mesNum = Number(r.mes);
                    let vMerc = Number(r.voosMercado) || 0;
                    let pMerc = Number(r.passMercado) || 0;

                    if (vMerc > 0) {
                        mesesMerc.push({
                            mes: mesNum,
                            quantidadeVoos: vMerc,
                            totalPassageiros: pMerc
                        });
                    }

                    if (id > 0) {
                        let vComp = Number(r.voosCompanhia) || 0;
                        let pComp = Number(r.passCompanhia) || 0;
                        if (vComp > 0) {
                            mesesComp.push({
                                mes: mesNum,
                                quantidadeVoos: vComp,
                                totalPassageiros: pComp
                            });
                        }
                    }
                }

                mesesMerc.sort(function (a, b) {
                    return b.totalPassageiros - a.totalPassageiros || b.quantidadeVoos - a.quantidadeVoos;
                });
                mesesComp.sort(function (a, b) {
                    return b.totalPassageiros - a.totalPassageiros || b.quantidadeVoos - a.quantidadeVoos;
                });

                let compItem = montarMesProcuraRotasItem(mesesComp, nomesMeses);
                let mercItem = montarMesProcuraRotasItem(mesesMerc, nomesMeses);

                return {
                    janela: janelaInfo.codigo,
                    anoReferencia: janelaInfo.rotulo,
                    mesNome: compItem.mesNome || "Sem dados",
                    mesNumero: compItem.mesNumero,
                    shareGeral: compItem.percentual || 0,
                    vsAnoAnterior: null,
                    suaCompanhia: compItem,
                    mercado: mercItem
                };
            });
    });
}

module.exports = {
    obterBenchmarkOcupacao,
    obterVolumeMedioPassageiros,
    obterMesMaiorProcura,
    obterTaxaOcupacaoMedia,
    obterRotaMaiorIncidencia,
    obterAeroportoMenorProcura,
    obterHubMaiorCirculacao,
    obterMesMaiorProcuraRotas
};
