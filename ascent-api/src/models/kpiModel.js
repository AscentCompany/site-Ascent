var database = require("../../database/config");
var { resolverJanela, montarFiltroData, CONDICAO_VOO_PASSAGEIROS } = require("../utils/janelaAnalise");

// Totais de passageiros/assentos da companhia na janela (partidas), sempre retornando a companhia
function montarSqlOcupacaoCompanhia(clausulaData) {
    return `
        SELECT
            c.idCompanhia,
            c.nomeCompanhia,
            COALESCE(dados.totalPassageiros, 0) AS totalPassageiros,
            COALESCE(dados.totalAssentos, 0) AS totalAssentos,
            (dados.totalPassageiros / NULLIF(dados.totalAssentos, 0)) * 100 AS taxaOcupacao
        FROM companhia c
        LEFT JOIN (
            SELECT
                SUM(v.qtdPassageiros) AS totalPassageiros,
                SUM(av.numAssentos) AS totalAssentos
            FROM voo v
            STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
            STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
            WHERE v.fkCompanhia = ?
              ${clausulaData}
              AND ${CONDICAO_VOO_PASSAGEIROS}
              AND av.numAssentos > 0
        ) dados ON 1 = 1
        WHERE c.idCompanhia = ?;
    `;
}

function obterBenchmarkOcupacao(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);

    let sqlBenchmark = `
        SELECT
            c.idCompanhia,
            c.nomeCompanhia,
            voos.totalPassageiros,
            voos.totalAssentos,
            (voos.totalPassageiros / NULLIF(voos.totalAssentos, 0)) * 100 AS taxaOcupacao
        FROM (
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
        ) voos
        JOIN companhia c ON c.idCompanhia = voos.fkCompanhia
        ORDER BY taxaOcupacao DESC
        LIMIT 1;
    `;

    let sqlSuaCompanhia = montarSqlOcupacaoCompanhia(filtro.clausula);

    let resposta = {
        janela: janelaInfo.codigo,
        anoReferencia: janelaInfo.rotulo,
        benchmark: null,
        suaCompanhia: null
    };

    return database.executar(sqlBenchmark, [...filtro.params])
        .then(function (resultadoBenchmark) {
            if (resultadoBenchmark.length > 0) {
                resposta.benchmark = resultadoBenchmark[0];
            }

            return database.executar(sqlSuaCompanhia, [id, ...filtro.params, id]);
        })
        .then(function (resultadoSuaCompanhia) {
            if (resultadoSuaCompanhia.length > 0) {
                resposta.suaCompanhia = resultadoSuaCompanhia[0];
            }

            return resposta;
        });
}

function obterVolumeMedioPassageiros(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0 || id % 1 !== 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);

    let sqlMercado = `
        SELECT
            AVG(v.qtdPassageiros) AS mediaMercado,
            COALESCE(SUM(v.qtdPassageiros), 0) AS totalPassageiros,
            COUNT(*) AS totalVoos
        FROM aeroportoDirecao ad
        STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
        WHERE ad.direcao = 'Partida'
          ${filtro.clausula}
          AND ${CONDICAO_VOO_PASSAGEIROS};
    `;

    let sqlCompanhia = `
        SELECT
            AVG(v.qtdPassageiros) AS mediaCompanhia,
            COALESCE(SUM(v.qtdPassageiros), 0) AS totalPassageiros,
            COUNT(*) AS totalVoos
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
        WHERE v.fkCompanhia = ?
          ${filtro.clausula}
          AND ${CONDICAO_VOO_PASSAGEIROS};
    `;

    let resposta = {
        janela: janelaInfo.codigo,
        anoReferencia: janelaInfo.rotulo,
        mediaMercado: null,
        mediaCompanhia: null,
        totalPassageirosMercado: 0,
        totalVoosMercado: 0,
        totalPassageirosCompanhia: 0,
        totalVoosCompanhia: 0
    };

    return database.executar(sqlMercado, [...filtro.params])
        .then(function (resultadoMercado) {
            if (resultadoMercado.length > 0) {
                resposta.mediaMercado = resultadoMercado[0].mediaMercado;
                resposta.totalPassageirosMercado = Number(resultadoMercado[0].totalPassageiros) || 0;
                resposta.totalVoosMercado = Number(resultadoMercado[0].totalVoos) || 0;
            }

            return database.executar(sqlCompanhia, [id, ...filtro.params]);
        })
        .then(function (resultadoCompanhia) {
            if (resultadoCompanhia.length > 0) {
                resposta.mediaCompanhia = resultadoCompanhia[0].mediaCompanhia;
                resposta.totalPassageirosCompanhia = Number(resultadoCompanhia[0].totalPassageiros) || 0;
                resposta.totalVoosCompanhia = Number(resultadoCompanhia[0].totalVoos) || 0;
            }

            return resposta;
        });
}

function obterMesMaiorProcura(janela, idCompanhia) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0 || id % 1 !== 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);

    let sqlMesesMercado = `
        SELECT
            MONTH(ad.dia) AS mes,
            SUM(v.qtdPassageiros) AS totalPassageiros,
            SUM(av.numAssentos) AS totalAssentos,
            (SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0)) * 100 AS taxaOcupacao
        FROM aeroportoDirecao ad
        STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
        WHERE ad.direcao = 'Partida'
          ${filtro.clausula}
          AND ad.dia IS NOT NULL
          AND ${CONDICAO_VOO_PASSAGEIROS}
          AND av.numAssentos > 0
        GROUP BY MONTH(ad.dia)
        ORDER BY taxaOcupacao DESC;
    `;

    let sqlMesesCompanhia = `
        SELECT
            MONTH(ad.dia) AS mes,
            SUM(v.qtdPassageiros) AS totalPassageiros,
            SUM(av.numAssentos) AS totalAssentos,
            (SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0)) * 100 AS taxaOcupacao
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
        WHERE v.fkCompanhia = ?
          ${filtro.clausula}
          AND ad.dia IS NOT NULL
          AND ${CONDICAO_VOO_PASSAGEIROS}
          AND av.numAssentos > 0
        GROUP BY MONTH(ad.dia)
        ORDER BY taxaOcupacao DESC;
    `;

    let resposta = {
        janela: janelaInfo.codigo,
        anoAnalisado: janelaInfo.rotulo,
        anoReferencia: janelaInfo.rotulo,
        meses: [],
        mesesCompanhia: [],
        mesAnoAnterior: null
    };

    let promessaCompanhia = id > 0
        ? database.executar(sqlMesesCompanhia, [id, ...filtro.params])
        : Promise.resolve([]);

    return Promise.all([
        database.executar(sqlMesesMercado, [...filtro.params]),
        promessaCompanhia
    ])
        .then(function (resultados) {
            let resultadoMeses = resultados[0];
            resposta.meses = resultadoMeses;
            resposta.mesesCompanhia = resultados[1] || [];

            if (resultadoMeses.length === 0 || !janelaInfo.ehAnoUnico) {
                return [];
            }

            let mesCampeao = Number(resultadoMeses[0].mes);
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

            return database.executar(sqlMesAnoAnterior, [dataMesAnterior, dataMesAnterior]);
        })
        .then(function (resultadoAnoAnterior) {
            if (resultadoAnoAnterior.length > 0) {
                resposta.mesAnoAnterior = resultadoAnoAnterior[0];
            }
            return resposta;
        });
}

function obterTaxaOcupacaoMedia(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0 || id % 1 !== 0) {
        id = 0;
    }

    let janelaInfo = resolverJanela(janela);
    let filtro = montarFiltroData("ad.dia", janelaInfo);

    let sqlMercado = `
        SELECT
            COALESCE(SUM(v.qtdPassageiros), 0) AS totalPassageiros,
            COALESCE(SUM(av.numAssentos), 0) AS totalAssentos,
            (SUM(v.qtdPassageiros) / NULLIF(SUM(av.numAssentos), 0)) * 100 AS taxaOcupacaoMercado
        FROM aeroportoDirecao ad
        STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
        STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
        WHERE ad.direcao = 'Partida'
          ${filtro.clausula}
          AND ${CONDICAO_VOO_PASSAGEIROS}
          AND av.numAssentos > 0;
    `;

    let sqlCompanhia = montarSqlOcupacaoCompanhia(filtro.clausula);

    let resposta = {
        janela: janelaInfo.codigo,
        anoReferencia: janelaInfo.rotulo,
        taxaOcupacaoMercado: null,
        totalPassageirosMercado: 0,
        totalAssentosMercado: 0,
        suaCompanhia: null
    };

    return database.executar(sqlMercado, [...filtro.params])
        .then(function (resultadoMercado) {
            if (resultadoMercado.length > 0) {
                resposta.taxaOcupacaoMercado = resultadoMercado[0].taxaOcupacaoMercado;
                resposta.totalPassageirosMercado = Number(resultadoMercado[0].totalPassageiros) || 0;
                resposta.totalAssentosMercado = Number(resultadoMercado[0].totalAssentos) || 0;
            }

            return database.executar(sqlCompanhia, [id, ...filtro.params, id]);
        })
        .then(function (resultadoCompanhia) {
            if (resultadoCompanhia.length > 0) {
                let linha = resultadoCompanhia[0];
                linha.taxaOcupacaoCompanhia = linha.taxaOcupacao;
                resposta.suaCompanhia = linha;
            }

            return resposta;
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

function obterRotaMaiorIncidencia(idCompanhia, janela) {
    let id = Number(idCompanhia);
    if (isNaN(id) || id <= 0) id = 0;

    let janelaInfo = resolverJanela(janela);
    let filtroAd = montarFiltroData("ad.dia", janelaInfo);
    let filtroPartida = montarFiltroData("partida.dia", janelaInfo);

    let sqlTotalCompanhia = `
        SELECT COUNT(DISTINCT v.idVoo) AS totalVoos
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
        WHERE v.fkCompanhia = ?
          ${filtroAd.clausula}
          AND ${CONDICAO_VOO_PASSAGEIROS};
    `;

    let sqlRotaCompanhia = `
        SELECT
            top.idOrigem,
            top.idDestino,
            NULLIF(TRIM(origem.iata), '') AS iataOrigem,
            NULLIF(TRIM(destino.iata), '') AS iataDestino,
            NULLIF(TRIM(origem.icao), '') AS icaoOrigem,
            NULLIF(TRIM(destino.icao), '') AS icaoDestino,
            COALESCE(NULLIF(TRIM(origem.nomeAeroporto), ''), NULLIF(TRIM(origem.municipio), ''), CONCAT('Aeroporto ', origem.idAeroporto)) AS nomeOrigem,
            COALESCE(NULLIF(TRIM(destino.nomeAeroporto), ''), NULLIF(TRIM(destino.municipio), ''), CONCAT('Aeroporto ', destino.idAeroporto)) AS nomeDestino,
            top.quantidadeVoos,
            top.totalPassageiros
        FROM (
            SELECT
                partida.fkAeroporto AS idOrigem,
                chegada.fkAeroporto AS idDestino,
                COUNT(DISTINCT v.idVoo) AS quantidadeVoos,
                SUM(v.qtdPassageiros) AS totalPassageiros
            FROM voo v
            STRAIGHT_JOIN aeroportoDirecao partida ON partida.fkVoo = v.idVoo AND partida.direcao = 'Partida'
            STRAIGHT_JOIN aeroportoDirecao chegada ON chegada.fkVoo = v.idVoo AND chegada.direcao = 'Destino'
            WHERE v.fkCompanhia = ?
              ${filtroPartida.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS}
            GROUP BY partida.fkAeroporto, chegada.fkAeroporto
            ORDER BY quantidadeVoos DESC, totalPassageiros DESC
            LIMIT 1
        ) top
        JOIN aeroporto origem ON origem.idAeroporto = top.idOrigem
        JOIN aeroporto destino ON destino.idAeroporto = top.idDestino;
    `;

    let sqlTotalMercado = `
        SELECT COUNT(*) AS totalVoos
        FROM aeroportoDirecao ad
        STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
        WHERE ad.direcao = 'Partida'
          ${filtroAd.clausula}
          AND ${CONDICAO_VOO_PASSAGEIROS};
    `;

    let sqlRotaMercado = `
        SELECT
            top.idOrigem,
            top.idDestino,
            NULLIF(TRIM(origem.iata), '') AS iataOrigem,
            NULLIF(TRIM(destino.iata), '') AS iataDestino,
            NULLIF(TRIM(origem.icao), '') AS icaoOrigem,
            NULLIF(TRIM(destino.icao), '') AS icaoDestino,
            COALESCE(NULLIF(TRIM(origem.nomeAeroporto), ''), NULLIF(TRIM(origem.municipio), ''), CONCAT('Aeroporto ', origem.idAeroporto)) AS nomeOrigem,
            COALESCE(NULLIF(TRIM(destino.nomeAeroporto), ''), NULLIF(TRIM(destino.municipio), ''), CONCAT('Aeroporto ', destino.idAeroporto)) AS nomeDestino,
            top.quantidadeVoos,
            top.totalPassageiros
        FROM (
            SELECT
                partida.fkAeroporto AS idOrigem,
                chegada.fkAeroporto AS idDestino,
                COUNT(*) AS quantidadeVoos,
                SUM(v.qtdPassageiros) AS totalPassageiros
            FROM aeroportoDirecao partida
            STRAIGHT_JOIN voo v ON v.idVoo = partida.fkVoo
            STRAIGHT_JOIN aeroportoDirecao chegada ON chegada.fkVoo = v.idVoo AND chegada.direcao = 'Destino'
            WHERE partida.direcao = 'Partida'
              ${filtroPartida.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS}
            GROUP BY partida.fkAeroporto, chegada.fkAeroporto
            ORDER BY quantidadeVoos DESC, totalPassageiros DESC
            LIMIT 1
        ) top
        JOIN aeroporto origem ON origem.idAeroporto = top.idOrigem
        JOIN aeroporto destino ON destino.idAeroporto = top.idDestino;
    `;

    return Promise.all([
        database.executar(sqlTotalCompanhia, [id, ...filtroAd.params]),
        database.executar(sqlRotaCompanhia, [id, ...filtroPartida.params]),
        database.executar(sqlTotalMercado, [...filtroAd.params]),
        database.executar(sqlRotaMercado, [...filtroPartida.params])
    ]).then(function (resultados) {
        let totalComp = resultados[0].length > 0 ? Number(resultados[0][0].totalVoos) || 0 : 0;
        let rotaCompRow = resultados[1].length > 0 ? resultados[1][0] : null;
        let totalMerc = resultados[2].length > 0 ? Number(resultados[2][0].totalVoos) || 0 : 0;
        let rotaMercRow = resultados[3].length > 0 ? resultados[3][0] : null;

        return {
            janela: janelaInfo.codigo,
            anoReferencia: janelaInfo.rotulo,
            suaCompanhia: montarRotaIncidenciaItem(rotaCompRow, totalComp),
            mercado: montarRotaIncidenciaItem(rotaMercRow, totalMerc)
        };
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

    let sqlCompanhia = `
        SELECT
            top.idAeroporto,
            NULLIF(TRIM(a.iata), '') AS iata,
            NULLIF(TRIM(a.icao), '') AS icao,
            COALESCE(NULLIF(TRIM(a.nomeAeroporto), ''), NULLIF(TRIM(a.municipio), ''), CONCAT('Aeroporto ', a.idAeroporto)) AS nomeAeroporto,
            top.quantidadeVoos,
            top.totalPassageiros,
            top.totalAssentos
        FROM (
            SELECT
                ad.fkAeroporto AS idAeroporto,
                COUNT(*) AS quantidadeVoos,
                SUM(v.qtdPassageiros) AS totalPassageiros,
                SUM(av.numAssentos) AS totalAssentos
            FROM voo v
            STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
            STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
            WHERE v.fkCompanhia = ?
              ${filtro.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS}
              AND av.numAssentos > 0
            GROUP BY ad.fkAeroporto
            ORDER BY totalPassageiros ASC, quantidadeVoos ASC
            LIMIT 1
        ) top
        JOIN aeroporto a ON a.idAeroporto = top.idAeroporto;
    `;

    let sqlMercado = `
        SELECT
            top.idAeroporto,
            NULLIF(TRIM(a.iata), '') AS iata,
            NULLIF(TRIM(a.icao), '') AS icao,
            COALESCE(NULLIF(TRIM(a.nomeAeroporto), ''), NULLIF(TRIM(a.municipio), ''), CONCAT('Aeroporto ', a.idAeroporto)) AS nomeAeroporto,
            top.quantidadeVoos,
            top.totalPassageiros,
            top.totalAssentos
        FROM (
            SELECT
                ad.fkAeroporto AS idAeroporto,
                COUNT(*) AS quantidadeVoos,
                SUM(v.qtdPassageiros) AS totalPassageiros,
                SUM(av.numAssentos) AS totalAssentos
            FROM aeroportoDirecao ad
            STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
            STRAIGHT_JOIN aviao av ON av.idAviao = v.fkAviao
            WHERE ad.direcao = 'Partida'
              ${filtro.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS}
              AND av.numAssentos > 0
            GROUP BY ad.fkAeroporto
            ORDER BY totalPassageiros ASC, quantidadeVoos ASC
            LIMIT 1
        ) top
        JOIN aeroporto a ON a.idAeroporto = top.idAeroporto;
    `;

    return Promise.all([
        database.executar(sqlCompanhia, [id, ...filtro.params]),
        database.executar(sqlMercado, [...filtro.params])
    ]).then(function (resultados) {
        let compRow = resultados[0].length > 0 ? resultados[0][0] : null;
        let mercRow = resultados[1].length > 0 ? resultados[1][0] : null;

        return {
            janela: janelaInfo.codigo,
            anoReferencia: janelaInfo.rotulo,
            suaCompanhia: montarAeroportoMenorProcuraItem(compRow),
            mercado: montarAeroportoMenorProcuraItem(mercRow)
        };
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

    let sqlTotalCompanhia = `
        SELECT COUNT(DISTINCT v.idVoo) AS totalVoos
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo
        WHERE v.fkCompanhia = ?
          ${filtro.clausula}
          AND ${CONDICAO_VOO_PASSAGEIROS};
    `;

    let sqlHubCompanhia = `
        SELECT
            top.idAeroporto,
            NULLIF(TRIM(a.iata), '') AS iata,
            NULLIF(TRIM(a.icao), '') AS icao,
            COALESCE(NULLIF(TRIM(a.nomeAeroporto), ''), NULLIF(TRIM(a.municipio), ''), CONCAT('Aeroporto ', a.idAeroporto)) AS nomeAeroporto,
            top.voosNoAeroporto
        FROM (
            SELECT
                ad.fkAeroporto AS idAeroporto,
                COUNT(DISTINCT v.idVoo) AS voosNoAeroporto
            FROM voo v
            STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo
            WHERE v.fkCompanhia = ?
              ${filtro.clausula}
              AND ${CONDICAO_VOO_PASSAGEIROS}
            GROUP BY ad.fkAeroporto
            ORDER BY voosNoAeroporto DESC
            LIMIT 1
        ) top
        JOIN aeroporto a ON a.idAeroporto = top.idAeroporto;
    `;

    let sqlTotalMercado = `
        SELECT COUNT(DISTINCT ad.fkVoo) AS totalVoos
        FROM aeroportoDirecao ad
        STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
        WHERE ${CONDICAO_VOO_PASSAGEIROS}
          ${filtro.clausula};
    `;

    let sqlHubMercado = `
        SELECT
            top.idAeroporto,
            NULLIF(TRIM(a.iata), '') AS iata,
            NULLIF(TRIM(a.icao), '') AS icao,
            COALESCE(NULLIF(TRIM(a.nomeAeroporto), ''), NULLIF(TRIM(a.municipio), ''), CONCAT('Aeroporto ', a.idAeroporto)) AS nomeAeroporto,
            top.voosNoAeroporto
        FROM (
            SELECT
                ad.fkAeroporto AS idAeroporto,
                COUNT(*) AS voosNoAeroporto
            FROM aeroportoDirecao ad
            STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
            WHERE ${CONDICAO_VOO_PASSAGEIROS}
              ${filtro.clausula}
            GROUP BY ad.fkAeroporto
            ORDER BY voosNoAeroporto DESC
            LIMIT 1
        ) top
        JOIN aeroporto a ON a.idAeroporto = top.idAeroporto;
    `;

    return Promise.all([
        database.executar(sqlTotalCompanhia, [id, ...filtro.params]),
        database.executar(sqlHubCompanhia, [id, ...filtro.params]),
        database.executar(sqlTotalMercado, [...filtro.params]),
        database.executar(sqlHubMercado, [...filtro.params])
    ]).then(function (resultados) {
        let totalComp = resultados[0].length > 0 ? Number(resultados[0][0].totalVoos) || 0 : 0;
        let hubCompRow = resultados[1].length > 0 ? resultados[1][0] : null;
        let totalMerc = resultados[2].length > 0 ? Number(resultados[2][0].totalVoos) || 0 : 0;
        let hubMercRow = resultados[3].length > 0 ? resultados[3][0] : null;

        return {
            janela: janelaInfo.codigo,
            anoReferencia: janelaInfo.rotulo,
            suaCompanhia: montarHubCirculacaoItem(hubCompRow, totalComp),
            mercado: montarHubCirculacaoItem(hubMercRow, totalMerc)
        };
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

    let sqlMesesCompanhia = `
        SELECT
            MONTH(ad.dia) AS mes,
            COUNT(DISTINCT v.idVoo) AS quantidadeVoos,
            SUM(v.qtdPassageiros) AS totalPassageiros
        FROM voo v
        STRAIGHT_JOIN aeroportoDirecao ad ON ad.fkVoo = v.idVoo AND ad.direcao = 'Partida'
        WHERE v.fkCompanhia = ?
          ${filtro.clausula}
          AND ad.dia IS NOT NULL
          AND ${CONDICAO_VOO_PASSAGEIROS}
        GROUP BY MONTH(ad.dia)
        ORDER BY totalPassageiros DESC, quantidadeVoos DESC;
    `;

    let sqlMesesMercado = `
        SELECT
            MONTH(ad.dia) AS mes,
            COUNT(*) AS quantidadeVoos,
            SUM(v.qtdPassageiros) AS totalPassageiros
        FROM aeroportoDirecao ad
        STRAIGHT_JOIN voo v ON v.idVoo = ad.fkVoo
        WHERE ad.direcao = 'Partida'
          ${filtro.clausula}
          AND ad.dia IS NOT NULL
          AND ${CONDICAO_VOO_PASSAGEIROS}
        GROUP BY MONTH(ad.dia)
        ORDER BY totalPassageiros DESC, quantidadeVoos DESC;
    `;

    return Promise.all([
        database.executar(sqlMesesCompanhia, [id, ...filtro.params]),
        database.executar(sqlMesesMercado, [...filtro.params])
    ]).then(function (resultados) {
        let compItem = montarMesProcuraRotasItem(resultados[0], nomesMeses);
        let mercItem = montarMesProcuraRotasItem(resultados[1], nomesMeses);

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
