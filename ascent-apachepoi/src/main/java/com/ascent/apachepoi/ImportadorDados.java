package com.ascent.apachepoi;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Time;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;

/**
 * Importador em lote.
 *
 * Estratégia:
 *  - uma única conexão para todo o processo;
 *  - listas em memória (ArrayList) das chaves já existentes no banco, evitando SELECT por linha;
 *  - INSERTs de voo e aeroportoDirecao agrupados com addBatch/executeBatch;
 *  - commit por lote, mantendo o volume de dados pendente baixo;
 *  - as chaves geradas dos voos são usadas para amarrar as direções.
 */
public class ImportadorDados extends LeitorExcel.ConsumidorLinha {

    private static final int TAMANHO_LOTE = 5_000;

    private final Connection        conexao;
    private final PreparedStatement insertCompanhia;
    private final PreparedStatement insertAviao;
    private final PreparedStatement insertAeroporto;
    private final PreparedStatement updateAeroportoIcao;
    private final PreparedStatement updateAeroportoIata;
    private final PreparedStatement insertVoo;
    private final PreparedStatement insertDirecao;

    private final List<Integer>   codigosCompanhia = new ArrayList<>();
    private final List<Integer>   idsCompanhia     = new ArrayList<>();
    private final List<Aviao>     avioesCache      = new ArrayList<>();
    private final List<Aeroporto> aeroportosCache  = new ArrayList<>();

    private final List<Integer> companhiasVistas = new ArrayList<>();
    private final List<String>  avioesVistos     = new ArrayList<>();
    private final List<String>  aeroportosVistos = new ArrayList<>();

    private Integer idCompanhiaPadrao = null;
    private Integer idAviaoPadrao     = null;

    private final List<DirecaoPendente> direcoesPendentes = new ArrayList<>();
    private int voosNoLote = 0;

    private int voosInseridos     = 0;
    private int direcoesInseridas = 0;

    private static final class DirecaoPendente {
        private final int       indiceVoo;
        private final int       fkAeroporto;
        private final String    direcao;
        private final LocalDate dia;
        private final LocalTime hora;

        private DirecaoPendente(int indiceVoo, int fkAeroporto, String direcao, LocalDate dia, LocalTime hora) {
            this.indiceVoo  = indiceVoo;
            this.fkAeroporto = fkAeroporto;
            this.direcao    = direcao;
            this.dia        = dia;
            this.hora       = hora;
        }
    }

    public ImportadorDados(DataSource dataSource) throws SQLException {
        this.conexao = dataSource.getConnection();
        this.conexao.setAutoCommit(false);

        this.insertCompanhia = conexao.prepareStatement(
                "INSERT INTO companhia (codCompanhia, nomeCompanhia, paisCompanhia, razaoSocial, cnpj) VALUES (?,?,?,?,?)",
                Statement.RETURN_GENERATED_KEYS);
        this.insertAviao = conexao.prepareStatement(
                "INSERT INTO aviao (numAssentos, modelo) VALUES (?,?)",
                Statement.RETURN_GENERATED_KEYS);
        this.insertAeroporto = conexao.prepareStatement(
                "INSERT INTO aeroporto (nomeAeroporto, municipio, uf, regiao, pais, icao, iata) VALUES (?,?,?,?,?,?,?)",
                Statement.RETURN_GENERATED_KEYS);
        this.updateAeroportoIcao = conexao.prepareStatement(
                "UPDATE aeroporto SET icao = ? WHERE idAeroporto = ? AND (icao IS NULL OR TRIM(icao) = '')");
        this.updateAeroportoIata = conexao.prepareStatement(
                "UPDATE aeroporto SET iata = ? WHERE idAeroporto = ? AND (iata IS NULL OR TRIM(iata) = '')");
        this.insertVoo = conexao.prepareStatement(
                "INSERT INTO voo (numVoo, tipoVoo, qtdPassageiros, fkCompanhia, fkAviao) VALUES (?,?,?,?,?)",
                Statement.RETURN_GENERATED_KEYS);
        this.insertDirecao = conexao.prepareStatement(
                "INSERT INTO aeroportoDirecao (fkAeroporto, fkVoo, direcao, dia, hora) VALUES (?,?,?,?,?)" +
                " ON DUPLICATE KEY UPDATE direcao=VALUES(direcao), dia=VALUES(dia), hora=VALUES(hora)");

        recarregarCaches();
        completarIatasExistentes();
    }

    // <editor-fold desc="Ciclo por arquivo">

    public void iniciarArquivo() {
        companhiasVistas.clear();
        avioesVistos.clear();
        aeroportosVistos.clear();
        voosInseridos     = 0;
        direcoesInseridas = 0;
    }

    public void finalizar() {
        try {
            descarregarLote();
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao gravar o lote final: " + e.getMessage(), e);
        }
    }

    /**
     * Maior idVoo existente no banco. Serve de marco zero do arquivo: tudo que
     * for inserido depois deste id pertence ao arquivo que está sendo processado.
     */
    public long maiorIdVoo() {
        try (Statement st = conexao.createStatement();
             ResultSet rs = st.executeQuery("SELECT COALESCE(MAX(idVoo), 0) FROM voo")) {
            return rs.next() ? rs.getLong(1) : 0L;
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao ler o maior idVoo: " + e.getMessage(), e);
        }
    }

    /**
     * Remove os voos (e as direções ligadas a eles) gravados por uma importação
     * interrompida, permitindo reprocessar o arquivo sem duplicar dados.
     * As tabelas de apoio (companhia, aviao, aeroporto) são preservadas: elas
     * são compartilhadas entre arquivos e os caches continuam válidos.
     */
    public void limparParcial(long idInicialVoo) {
        try {
            direcoesPendentes.clear();
            voosNoLote = 0;
            insertVoo.clearBatch();
            insertDirecao.clearBatch();

            try (PreparedStatement delDirecao = conexao.prepareStatement(
                    "DELETE ad FROM aeroportoDirecao ad " +
                    "INNER JOIN voo v ON ad.fkVoo = v.idVoo WHERE v.idVoo > ?")) {
                delDirecao.setLong(1, idInicialVoo);
                delDirecao.executeUpdate();
            }
            try (PreparedStatement delVoo = conexao.prepareStatement(
                    "DELETE FROM voo WHERE idVoo > ?")) {
                delVoo.setLong(1, idInicialVoo);
                delVoo.executeUpdate();
            }
            conexao.commit();

            voosInseridos     = 0;
            direcoesInseridas = 0;
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao limpar dados parciais (idVoo > " +
                    idInicialVoo + "): " + e.getMessage(), e);
        }
    }

    /**
     * Desfaz o lote pendente e recarrega os caches, garantindo que nenhum id
     * em memória aponte para um registro que foi desfeito pelo rollback.
     */
    public void reverter() {
        try { conexao.rollback(); } catch (SQLException ignored) { }
        direcoesPendentes.clear();
        voosNoLote = 0;
        try {
            insertVoo.clearBatch();
            insertDirecao.clearBatch();
        } catch (SQLException ignored) { }
        try {
            recarregarCaches();
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao recarregar os caches: " + e.getMessage(), e);
        }
    }

    public int getCompanhiasDistintas() { return companhiasVistas.size(); }
    public int getAvioesDistintos()     { return avioesVistos.size(); }
    public int getAeroportosDistintos() { return aeroportosVistos.size(); }
    public int getVoosInseridos()       { return voosInseridos; }
    public int getDirecoesInseridas()   { return direcoesInseridas; }

    // </editor-fold>

    @Override
    public void consumir(LinhaVoo linha) {
        Integer idCompanhia = obterOuCriarCompanhia(linha.getCompanhia());
        if (idCompanhia == null) return;

        Integer idAviao = obterOuCriarAviao(linha.getAviao());
        if (idAviao == null) idAviao = obterAviaoPadrao();

        Integer idOrigem = obterOuCriarAeroporto(linha.getAeroportoOrigem());
        if (idOrigem == null) return;

        Voo voo = linha.getVoo();
        try {
            insertVoo.setInt(1, valor(voo.getNumVoo()));
            insertVoo.setInt(2, valor(voo.getTipoVoo()));
            insertVoo.setInt(3, valor(voo.getQtdPassageiros()));
            insertVoo.setInt(4, idCompanhia);
            insertVoo.setInt(5, idAviao);
            insertVoo.addBatch();
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao preparar voo: " + e.getMessage(), e);
        }

        int indiceVoo = voosNoLote++;
        adicionarDirecao(linha.getPartida(), indiceVoo, idOrigem);

        Integer idDestino = obterOuCriarAeroporto(linha.getAeroportoDestino());
        if (idDestino != null) {
            adicionarDirecao(linha.getChegada(), indiceVoo, idDestino);
        }

        if (voosNoLote >= TAMANHO_LOTE) {
            try {
                descarregarLote();
            } catch (SQLException e) {
                throw new RuntimeException("Falha ao gravar lote de voos: " + e.getMessage(), e);
            }
        }
    }

    private void adicionarDirecao(AeroportoDirecao ad, int indiceVoo, int fkAeroporto) {
        // Mantém a validação: direção sem data ou hora é descartada.
        if (ad == null || ad.getDia() == null || ad.getHora() == null) return;
        direcoesPendentes.add(new DirecaoPendente(
                indiceVoo, fkAeroporto, ad.getDirecao(), ad.getDia(), ad.getHora()));
    }

    private void descarregarLote() throws SQLException {
        if (voosNoLote == 0) return;

        int totalVoos = voosNoLote;
        insertVoo.executeBatch();

        int[] ids = new int[totalVoos];
        int   qtd = 0;
        try (ResultSet chaves = insertVoo.getGeneratedKeys()) {
            while (chaves.next()) {
                if (qtd < totalVoos) ids[qtd] = chaves.getInt(1);
                qtd++;
            }
        }
        if (qtd != totalVoos) {
            throw new SQLException("Quantidade de chaves geradas (" + qtd +
                    ") diferente da quantidade de voos do lote (" + totalVoos + ").");
        }

        for (DirecaoPendente d : direcoesPendentes) {
            insertDirecao.setInt(1, d.fkAeroporto);
            insertDirecao.setInt(2, ids[d.indiceVoo]);
            insertDirecao.setString(3, d.direcao);
            insertDirecao.setDate(4, Date.valueOf(d.dia));
            insertDirecao.setTime(5, Time.valueOf(d.hora));
            insertDirecao.addBatch();
        }
        if (!direcoesPendentes.isEmpty()) {
            insertDirecao.executeBatch();
        }

        conexao.commit();

        voosInseridos     += totalVoos;
        direcoesInseridas += direcoesPendentes.size();

        direcoesPendentes.clear();
        voosNoLote = 0;
        insertVoo.clearBatch();
        insertDirecao.clearBatch();
    }

    // <editor-fold desc="Caches e inserts auxiliares">

    private void recarregarCaches() throws SQLException {
        codigosCompanhia.clear();
        idsCompanhia.clear();
        avioesCache.clear();
        aeroportosCache.clear();
        idCompanhiaPadrao = null;
        idAviaoPadrao = null;

        try (Statement st = conexao.createStatement()) {
            try (ResultSet rs = st.executeQuery("SELECT codCompanhia, idCompanhia FROM companhia")) {
                while (rs.next()) {
                    int cod = rs.getInt(1);
                    if (!rs.wasNull()) {
                        codigosCompanhia.add(cod);
                        idsCompanhia.add(rs.getInt(2));
                    }
                }
            }
            try (ResultSet rs = st.executeQuery("SELECT modelo, idAviao FROM aviao")) {
                while (rs.next()) {
                    String modelo = rs.getString(1);
                    if (modelo != null) {
                        avioesCache.add(new Aviao(rs.getInt(2), 0, modelo));
                    }
                }
            }
            try (ResultSet rs = st.executeQuery("SELECT nomeAeroporto, idAeroporto, icao, iata FROM aeroporto")) {
                while (rs.next()) {
                    String nome = rs.getString(1);
                    int idAero = rs.getInt(2);
                    String icao = rs.getString(3);
                    String iata = rs.getString(4);
                    if (nome != null) {
                        aeroportosCache.add(new Aeroporto(idAero, nome, null, null, null, null, icao, iata));
                    }
                }
            }
        }
    }

    private Integer buscarIdCompanhiaPorCodigo(Integer codigo) {
        if (codigo == null) return null;
        for (int i = 0; i < codigosCompanhia.size(); i++) {
            if (codigo.equals(codigosCompanhia.get(i))) {
                return idsCompanhia.get(i);
            }
        }
        return null;
    }

    private Integer buscarIdAviaoPorModelo(String modelo) {
        if (modelo == null) return null;
        for (int i = 0; i < avioesCache.size(); i++) {
            if (modelo.equals(avioesCache.get(i).getModelo())) {
                return avioesCache.get(i).getIdAviao();
            }
        }
        return null;
    }

    private Aeroporto buscarAeroportoPorNome(String nome) {
        if (nome == null) return null;
        for (int i = 0; i < aeroportosCache.size(); i++) {
            if (nome.equals(aeroportosCache.get(i).getNomeAeroporto())) {
                return aeroportosCache.get(i);
            }
        }
        return null;
    }

    private Aeroporto buscarAeroportoPorId(int idAeroporto) {
        for (int i = 0; i < aeroportosCache.size(); i++) {
            Integer id = aeroportosCache.get(i).getIdAeroporto();
            if (id != null && id == idAeroporto) {
                return aeroportosCache.get(i);
            }
        }
        return null;
    }

    private void registrarCompanhiaVista(Integer codigo) {
        if (codigo != null && !companhiasVistas.contains(codigo)) {
            companhiasVistas.add(codigo);
        }
    }

    private void registrarAviaoVisto(String modelo) {
        if (modelo != null && !avioesVistos.contains(modelo)) {
            avioesVistos.add(modelo);
        }
    }

    private void registrarAeroportoVisto(String nome) {
        if (nome != null && !aeroportosVistos.contains(nome)) {
            aeroportosVistos.add(nome);
        }
    }

    private Integer obterOuCriarCompanhia(Companhia c) {
        if (c == null || c.getCodCompanhia() == null) return obterCompanhiaPadrao();

        Integer id = buscarIdCompanhiaPorCodigo(c.getCodCompanhia());
        if (id != null) {
            registrarCompanhiaVista(c.getCodCompanhia());
            return id;
        }

        try {
            insertCompanhia.setInt(1, c.getCodCompanhia());
            insertCompanhia.setString(2, texto(c.getNomeCompanhia(), "DESCONHECIDA"));
            insertCompanhia.setString(3, texto(c.getPaisCompanhia(), "BRASIL"));
            insertCompanhia.setString(4, texto(c.getRazaoSocial(), ""));
            insertCompanhia.setString(5, texto(c.getCnpj(), ""));
            insertCompanhia.executeUpdate();

            Integer novo = chaveGerada(insertCompanhia);
            if (novo != null) {
                codigosCompanhia.add(c.getCodCompanhia());
                idsCompanhia.add(novo);
                registrarCompanhiaVista(c.getCodCompanhia());
            }
            return novo;
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao inserir companhia: " + e.getMessage(), e);
        }
    }

    private Integer obterCompanhiaPadrao() {
        if (idCompanhiaPadrao != null) return idCompanhiaPadrao;

        Integer existente = buscarIdCompanhiaPorCodigo(-1);
        if (existente != null) {
            idCompanhiaPadrao = existente;
            return existente;
        }

        try {
            insertCompanhia.setInt(1, -1);
            insertCompanhia.setString(2, "DESCONHECIDA");
            insertCompanhia.setString(3, "BRASIL");
            insertCompanhia.setString(4, "");
            insertCompanhia.setString(5, "");
            insertCompanhia.executeUpdate();
            idCompanhiaPadrao = chaveGerada(insertCompanhia);
            if (idCompanhiaPadrao != null) {
                codigosCompanhia.add(-1);
                idsCompanhia.add(idCompanhiaPadrao);
            }
            return idCompanhiaPadrao;
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao inserir companhia padrão: " + e.getMessage(), e);
        }
    }

    private Integer obterOuCriarAviao(Aviao a) {
        if (a == null || a.getModelo() == null || a.getModelo().isBlank()) return obterAviaoPadrao();

        String modelo = a.getModelo();
        Integer id = buscarIdAviaoPorModelo(modelo);
        if (id != null) {
            registrarAviaoVisto(modelo);
            return id;
        }

        try {
            int assentos = a.getNumAssentos() != null ? a.getNumAssentos() : 0;
            insertAviao.setInt(1, assentos);
            insertAviao.setString(2, modelo);
            insertAviao.executeUpdate();

            Integer novo = chaveGerada(insertAviao);
            if (novo != null) {
                avioesCache.add(new Aviao(novo, assentos, modelo));
                registrarAviaoVisto(modelo);
            }
            return novo;
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao inserir avião: " + e.getMessage(), e);
        }
    }

    private Integer obterAviaoPadrao() {
        if (idAviaoPadrao != null) return idAviaoPadrao;

        Integer existente = buscarIdAviaoPorModelo("DESCONHECIDO");
        if (existente != null) {
            idAviaoPadrao = existente;
            return existente;
        }

        try {
            insertAviao.setInt(1, 0);
            insertAviao.setString(2, "DESCONHECIDO");
            insertAviao.executeUpdate();
            idAviaoPadrao = chaveGerada(insertAviao);
            if (idAviaoPadrao != null) {
                avioesCache.add(new Aviao(idAviaoPadrao, 0, "DESCONHECIDO"));
            }
            return idAviaoPadrao;
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao inserir avião padrão: " + e.getMessage(), e);
        }
    }

    private void completarIatasExistentes() throws SQLException {
        int atualizados = 0;
        try (Statement st = conexao.createStatement();
             ResultSet rs = st.executeQuery(
                     "SELECT idAeroporto, icao, nomeAeroporto, municipio, uf " +
                     "FROM aeroporto WHERE iata IS NULL OR TRIM(iata) = ''");
             PreparedStatement ps = conexao.prepareStatement(
                     "UPDATE aeroporto SET iata = ? WHERE idAeroporto = ? AND (iata IS NULL OR TRIM(iata) = '')")) {
            while (rs.next()) {
                int idAero = rs.getInt(1);
                String icao = rs.getString(2);
                String nome = rs.getString(3);
                String municipio = rs.getString(4);
                String uf = rs.getString(5);

                String iata = resolverIata(icao, nome, municipio, uf);
                if (!iata.isEmpty()) {
                    ps.setString(1, iata);
                    ps.setInt(2, idAero);
                    ps.addBatch();
                    Aeroporto emCache = buscarAeroportoPorId(idAero);
                    if (emCache != null) emCache.setIata(iata);
                    atualizados++;
                }
            }
            if (atualizados > 0) {
                ps.executeBatch();
            }
        }
        if (atualizados > 0) {
            conexao.commit();
        }
    }

    private Integer obterOuCriarAeroporto(Aeroporto a) {
        if (a == null || a.getNomeAeroporto() == null || a.getNomeAeroporto().isBlank()) return null;

        String nome = a.getNomeAeroporto();
        String icao = texto(a.getIcao(), "").trim().toUpperCase();
        String iata = texto(a.getIata(), "").trim().toUpperCase();
        if (iata.isEmpty()) {
            iata = resolverIata(icao, nome, a.getMunicipio(), a.getUf());
        }

        Aeroporto existente = buscarAeroportoPorNome(nome);
        if (existente != null) {
            int id = existente.getIdAeroporto();
            boolean jaTemIcao = existente.getIcao() != null && !existente.getIcao().isBlank();
            if (!icao.isEmpty() && !jaTemIcao) {
                try {
                    updateAeroportoIcao.setString(1, icao);
                    updateAeroportoIcao.setInt(2, id);
                    updateAeroportoIcao.executeUpdate();
                    existente.setIcao(icao);
                } catch (SQLException e) {
                    throw new RuntimeException("Falha ao atualizar ICAO do aeroporto: " + e.getMessage(), e);
                }
            }
            boolean jaTemIata = existente.getIata() != null && !existente.getIata().isBlank();
            if (!iata.isEmpty() && !jaTemIata) {
                try {
                    updateAeroportoIata.setString(1, iata);
                    updateAeroportoIata.setInt(2, id);
                    updateAeroportoIata.executeUpdate();
                    existente.setIata(iata);
                } catch (SQLException e) {
                    throw new RuntimeException("Falha ao atualizar IATA do aeroporto: " + e.getMessage(), e);
                }
            }
            registrarAeroportoVisto(nome);
            return id;
        }

        try {
            insertAeroporto.setString(1, nome);
            insertAeroporto.setString(2, texto(a.getMunicipio(), ""));
            insertAeroporto.setString(3, texto(a.getUf(), ""));
            insertAeroporto.setString(4, texto(a.getRegiao(), ""));
            insertAeroporto.setString(5, texto(a.getPais(), "BRASIL"));
            insertAeroporto.setString(6, icao);
            insertAeroporto.setString(7, iata);
            insertAeroporto.executeUpdate();

            Integer novo = chaveGerada(insertAeroporto);
            if (novo != null) {
                aeroportosCache.add(new Aeroporto(novo, nome, a.getMunicipio(), a.getUf(), a.getRegiao(), a.getPais(), icao, iata));
                registrarAeroportoVisto(nome);
            }
            return novo;
        } catch (SQLException e) {
            throw new RuntimeException("Falha ao inserir aeroporto: " + e.getMessage(), e);
        }
    }

    private Integer chaveGerada(PreparedStatement ps) throws SQLException {
        try (ResultSet rs = ps.getGeneratedKeys()) {
            return rs.next() ? rs.getInt(1) : null;
        }
    }

    // </editor-fold>

    // <editor-fold desc="Resolucao de IATA (fallback ICAO / nome)">

    public static String resolverIata(String icao, String nomeAeroporto, String municipio, String uf) {
        if (icao != null && !icao.isBlank()) {
            String codigoIata = iataPorIcao(icao.trim().toUpperCase());
            if (!codigoIata.isEmpty()) return codigoIata;
        }

        String nomeNorm = normalizarTextoBusca(nomeAeroporto);
        String munNorm  = normalizarTextoBusca(municipio);
        String ufNorm   = normalizarTextoBusca(uf);

        if (nomeNorm.contains("GUARULHOS") || nomeNorm.contains("FRANCO MONTORO")) return "GRU";
        if (nomeNorm.contains("GALEAO") || nomeNorm.contains("ANTONIO CARLOS JOBIM")) return "GIG";
        if (nomeNorm.contains("CONGONHAS")) return "CGH";
        if (nomeNorm.contains("VIRACOPOS")) return "VCP";
        if (nomeNorm.contains("JUSCELINO KUBITSCHEK") || munNorm.startsWith("BRASILIA")) return "BSB";
        if (nomeNorm.contains("CONFINS") || nomeNorm.contains("TANCREDO NEVES")) return "CNF";
        if (nomeNorm.contains("SANTOS DUMONT")) return "SDU";
        if (nomeNorm.contains("SALVADOR") || nomeNorm.contains("LUIS EDUARDO MAGALHAES")) return "SSA";
        if (nomeNorm.contains("GUARARAPES") || munNorm.startsWith("RECIFE")) return "REC";
        if (nomeNorm.contains("PINTO MARTINS") || munNorm.startsWith("FORTALEZA")) return "FOR";
        if (nomeNorm.contains("SALGADO FILHO") || munNorm.startsWith("PORTO ALEGRE")) return "POA";
        if (nomeNorm.contains("AFONSO PENA")) return "CWB";
        if (nomeNorm.contains("HERCILIO LUZ") || munNorm.startsWith("FLORIANOPOLIS")) return "FLN";
        if (nomeNorm.contains("EURICO DE AGUIAR SALLES") || munNorm.startsWith("VITORIA")) return "VIX";
        if (nomeNorm.contains("EDUARDO GOMES") || munNorm.startsWith("MANAUS")) return "MAO";
        if (nomeNorm.contains("VAL DE CANS") || munNorm.startsWith("BELEM")) return "BEL";
        if (nomeNorm.contains("SANTA GENOVEVA") || munNorm.startsWith("GOIANIA")) return "GYN";
        if (nomeNorm.contains("MARECHAL RONDON") || munNorm.startsWith("CUIABA")) return "CGB";
        if (nomeNorm.contains("ALUIZIO ALVES") || nomeNorm.contains("SAO GONCALO DO AMARANTE")) return "NAT";
        if (nomeNorm.contains("ZUMBI DOS PALMARES") || munNorm.startsWith("MACEIO")) return "MCZ";
        if (nomeNorm.contains("CATARATAS") || munNorm.startsWith("FOZ DO IGUACU")) return "IGU";
        if (nomeNorm.contains("VICTOR KONDER") || munNorm.startsWith("NAVEGANTES")) return "NVT";
        if (nomeNorm.contains("PORTO SEGURO")) return "BPS";
        if (nomeNorm.contains("CUNHA MACHADO") || munNorm.startsWith("SAO LUIS")) return "SLZ";
        if (nomeNorm.contains("CASTRO PINTO") || munNorm.startsWith("JOAO PESSOA")) return "JPA";
        if (nomeNorm.contains("PETRONIO PORTELLA") || munNorm.startsWith("TERESINA")) return "THE";
        if (nomeNorm.contains("SANTA MARIA") && "SE".equals(ufNorm)) return "AJU";
        if (munNorm.startsWith("CAMPO GRANDE") && "MS".equals(ufNorm)) return "CGR";
        if (nomeNorm.contains("JOSE RICHA") || munNorm.startsWith("LONDRINA")) return "LDB";
        if (nomeNorm.contains("LEITE LOPES") || munNorm.startsWith("RIBEIRAO PRETO")) return "RAO";
        if (nomeNorm.contains("CESAR BOMBONATO") || munNorm.startsWith("UBERLANDIA")) return "UDI";
        if (nomeNorm.contains("PAMPULHA")) return "PLU";
        if (nomeNorm.contains("BACACHERI")) return "BFH";
        if (nomeNorm.contains("CAMPO DE MARTE")) return "RTE";
        if (nomeNorm.contains("JACAREPAGUA")) return "RRJ";

        return "";
    }

    private static String normalizarTextoBusca(String valor) {
        if (valor == null || valor.isBlank()) return "";
        return valor.trim().toUpperCase()
                .replace('Á', 'A').replace('À', 'A').replace('Â', 'A').replace('Ã', 'A')
                .replace('É', 'E').replace('Ê', 'E')
                .replace('Í', 'I')
                .replace('Ó', 'O').replace('Ô', 'O').replace('Õ', 'O')
                .replace('Ú', 'U').replace('Ü', 'U')
                .replace('Ç', 'C');
    }

    private static String iataPorIcao(String icao) {
        return switch (icao) {
            // Principais aeroportos e capitais brasileiras
            case "SBGR" -> "GRU";
            case "SBGL" -> "GIG";
            case "SBSP" -> "CGH";
            case "SBKP" -> "VCP";
            case "SBBR" -> "BSB";
            case "SBCF" -> "CNF";
            case "SBRJ" -> "SDU";
            case "SBSV" -> "SSA";
            case "SBRF" -> "REC";
            case "SBFZ" -> "FOR";
            case "SBPA" -> "POA";
            case "SBCT" -> "CWB";
            case "SBFL" -> "FLN";
            case "SBVT" -> "VIX";
            case "SBEG" -> "MAO";
            case "SBBE" -> "BEL";
            case "SBGO" -> "GYN";
            case "SBCY" -> "CGB";
            case "SBSG", "SBNT" -> "NAT";
            case "SBMO" -> "MCZ";
            case "SBFI" -> "IGU";
            case "SBNF" -> "NVT";
            case "SBPS" -> "BPS";
            case "SBSL" -> "SLZ";
            case "SBJP" -> "JPA";
            case "SBTE" -> "THE";
            case "SBAR" -> "AJU";
            case "SBCG" -> "CGR";
            case "SBLO" -> "LDB";
            case "SBRP" -> "RAO";
            case "SBUL" -> "UDI";
            case "SBBH" -> "PLU";
            case "SBBI" -> "BFH";
            case "SBMT" -> "RTE";
            case "SBJR" -> "RRJ";
            case "SBPJ" -> "PMW";
            case "SBPV" -> "PVH";
            case "SBRB" -> "RBR";
            case "SBMQ" -> "MCP";
            case "SBBV" -> "BVB";
            // Regionais brasileiros frequentes na malha ANAC
            case "SBFN" -> "FEN";
            case "SBJU" -> "JDO";
            case "SBJE" -> "JJD";
            case "SNRU" -> "ARX";
            case "SBKG" -> "CPV";
            case "SBPL" -> "PNZ";
            case "SBIL" -> "IOS";
            case "SBVC", "SBQV" -> "VDC";
            case "SBTC" -> "UNA";
            case "SBLE" -> "LEC";
            case "SBUF" -> "PAV";
            case "SNBR" -> "BRA";
            case "SNTF" -> "TXF";
            case "SBPB" -> "PHB";
            case "SBIZ" -> "IMP";
            case "SBSN" -> "STM";
            case "SBMA" -> "MAB";
            case "SBCJ" -> "CKS";
            case "SBHT" -> "ATM";
            case "SBIH" -> "ITB";
            case "SBTB" -> "TMT";
            case "SBTF" -> "TFF";
            case "SBTT" -> "TBT";
            case "SBUA" -> "SJL";
            case "SWPI" -> "PIN";
            case "SWLB" -> "LBR";
            case "SWEI" -> "ERN";
            case "SWKO" -> "CIZ";
            case "SWCA" -> "CAF";
            case "SBCZ" -> "CZS";
            case "SBVH" -> "BVH";
            case "SBJI" -> "JPR";
            case "SSKW" -> "OAL";
            case "SWGN" -> "AUX";
            case "SBSI", "SWSI" -> "OPS";
            case "SBSO" -> "SMT";
            case "SBAT" -> "AFL";
            case "SBRD" -> "ROO";
            case "SWBG" -> "BPG";
            case "SBDO" -> "DOU";
            case "SBDB" -> "BYO";
            case "SBCR" -> "CMG";
            case "SBTG" -> "TJL";
            case "SBCN" -> "CLV";
            case "SWLC" -> "RVD";
            case "SBSR" -> "SJP";
            case "SBDN" -> "PPB";
            case "SBAE" -> "JTC";
            case "SBBA" -> "BAU";
            case "SBML" -> "MII";
            case "SBAU" -> "ARU";
            case "SBSJ" -> "SJK";
            case "SBCB" -> "CFB";
            case "SBME" -> "MEA";
            case "SBCP" -> "CAW";
            case "SBUR" -> "UBA";
            case "SBMK" -> "MOC";
            case "SBIP" -> "IPN";
            case "SBGV" -> "GVR";
            case "SBZM" -> "IZA";
            case "SBJF" -> "JDF";
            case "SBAX" -> "AAX";
            case "SBVG" -> "VAG";
            case "SNPD" -> "POJ";
            case "SBMG" -> "MGF";
            case "SBCA" -> "CAC";
            case "SBJV" -> "JOI";
            case "SBCH" -> "XAP";
            case "SBJA" -> "JJG";
            case "SBCX" -> "CXJ";
            case "SBPK" -> "PET";
            case "SBSM" -> "RIA";
            case "SBUG" -> "URG";
            case "SBPF" -> "PFB";
            case "SBNM" -> "GEL";
            case "SBBG" -> "BGX";
            case "SBPG" -> "PGZ";
            case "SBTD" -> "TOW";
            case "SSUM" -> "UMU";
            case "SBGU" -> "GPB";
            case "SSPB" -> "PTO";
            case "SBCD" -> "CFC";
            case "SBLJ" -> "LAJ";
            // Internacionais frequentes na malha ANAC
            case "SAEZ" -> "EZE";
            case "SABE" -> "AEP";
            case "SACO" -> "COR";
            case "SAME" -> "MDZ";
            case "SAAR" -> "ROS";
            case "SAZS" -> "BRC";
            case "SCEL" -> "SCL";
            case "SUMU" -> "MVD";
            case "SULS" -> "PDP";
            case "SGAS" -> "ASU";
            case "SLVR" -> "VVI";
            case "SLLP" -> "LPB";
            case "SPJC", "SPIM" -> "LIM";
            case "SKBO" -> "BOG";
            case "SKCG" -> "CTG";
            case "SEQM" -> "UIO";
            case "SEGU" -> "GYE";
            case "SVMI" -> "CCS";
            case "SYCJ" -> "GEO";
            case "SMJP" -> "PBM";
            case "SOCA" -> "CAY";
            case "MPTO" -> "PTY";
            case "MMMX" -> "MEX";
            case "MMUN" -> "CUN";
            case "MDPC" -> "PUJ";
            case "MUHA" -> "HAV";
            case "TNCC" -> "CUR";
            case "TNCA" -> "AUA";
            case "KMIA" -> "MIA";
            case "KMCO" -> "MCO";
            case "KFLL" -> "FLL";
            case "KJFK" -> "JFK";
            case "KEWR" -> "EWR";
            case "KATL" -> "ATL";
            case "KIAH" -> "IAH";
            case "KDFW" -> "DFW";
            case "KORD" -> "ORD";
            case "KLAX" -> "LAX";
            case "KBOS" -> "BOS";
            case "KIAD" -> "IAD";
            case "CYYZ" -> "YYZ";
            case "CYUL" -> "YUL";
            case "LPPT" -> "LIS";
            case "LPPR" -> "OPO";
            case "LEMD" -> "MAD";
            case "LEBL" -> "BCN";
            case "LFPG" -> "CDG";
            case "LFPO" -> "ORY";
            case "EGLL" -> "LHR";
            case "EGKK" -> "LGW";
            case "EDDF" -> "FRA";
            case "EDDM" -> "MUC";
            case "EHAM" -> "AMS";
            case "LIRF" -> "FCO";
            case "LIMC" -> "MXP";
            case "LSZH" -> "ZRH";
            case "LTFM", "LTBA" -> "IST";
            case "OMDB" -> "DXB";
            case "OTHH" -> "DOH";
            case "HAAB" -> "ADD";
            case "FAOR" -> "JNB";
            case "FACT" -> "CPT";
            case "FNLU" -> "LAD";
            case "GMMN" -> "CMN";
            case "GVNP" -> "RAI";
            case "GVAC" -> "SID";
            default -> "";
        };
    }

    // </editor-fold>

    private static int valor(Integer v) { return v != null ? v : 0; }

    private static String texto(String v, String padrao) {
        return (v != null && !v.isBlank()) ? v : padrao;
    }

    public void fechar() {
        try { insertCompanhia.close(); } catch (SQLException ignored) { }
        try { insertAviao.close(); }         catch (SQLException ignored) { }
        try { insertAeroporto.close(); }     catch (SQLException ignored) { }
        try { updateAeroportoIcao.close(); } catch (SQLException ignored) { }
        try { updateAeroportoIata.close(); } catch (SQLException ignored) { }
        try { insertVoo.close(); }           catch (SQLException ignored) { }
        try { insertDirecao.close(); }   catch (SQLException ignored) { }
        try { conexao.close(); }         catch (SQLException ignored) { }
    }
}
