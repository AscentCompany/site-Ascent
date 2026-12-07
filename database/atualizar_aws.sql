-- =============================================================
-- atualizar_aws.sql - Atualizacao segura e idempotente do banco
-- Compativel com MySQL 8.0 na AWS (Linux / Docker)
-- Pode rodar com o sistema no ar, sem derrubar nada.
-- =============================================================
USE ascent;
SET NAMES utf8mb4;

-- 1. Garante coluna idInicialVoo em logsServico
SET @col_exists := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'logsServico'
    AND COLUMN_NAME = 'idInicialVoo'
);
SET @sql_add_col := IF(
  @col_exists = 0,
  'ALTER TABLE logsServico ADD COLUMN idInicialVoo BIGINT NULL DEFAULT NULL;',
  'SELECT 1;'
);
PREPARE stmt_col FROM @sql_add_col;
EXECUTE stmt_col;
DEALLOCATE PREPARE stmt_col;

-- 1b. Garante coluna icao em aeroporto
SET @col_icao_exists := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'aeroporto'
    AND COLUMN_NAME = 'icao'
);
SET @sql_add_icao := IF(
  @col_icao_exists = 0,
  'ALTER TABLE aeroporto ADD COLUMN icao VARCHAR(10) NULL DEFAULT NULL;',
  'SELECT 1;'
);
PREPARE stmt_icao FROM @sql_add_icao;
EXECUTE stmt_icao;
DEALLOCATE PREPARE stmt_icao;

-- 1c. Garante coluna iata em aeroporto
SET @col_iata_exists := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'aeroporto'
    AND COLUMN_NAME = 'iata'
);
SET @sql_add_iata := IF(
  @col_iata_exists = 0,
  'ALTER TABLE aeroporto ADD COLUMN iata VARCHAR(10) NULL DEFAULT NULL;',
  'SELECT 1;'
);
PREPARE stmt_iata FROM @sql_add_iata;
EXECUTE stmt_iata;
DEALLOCATE PREPARE stmt_iata;

-- 1d. Garante indices compostos de performance para KPIs, Graficos e Recomendacoes
SET @idx1 := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'aeroportoDirecao' AND INDEX_NAME = 'idx_ad_direcao_dia_voo');
SET @sql_idx1 := IF(@idx1 = 0, 'CREATE INDEX idx_ad_direcao_dia_voo ON aeroportoDirecao (direcao, dia, fkVoo, fkAeroporto);', 'SELECT 1;');
PREPARE s_idx1 FROM @sql_idx1; EXECUTE s_idx1; DEALLOCATE PREPARE s_idx1;

SET @idx2 := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'aeroportoDirecao' AND INDEX_NAME = 'idx_ad_voo_direcao');
SET @sql_idx2 := IF(@idx2 = 0, 'CREATE INDEX idx_ad_voo_direcao ON aeroportoDirecao (fkVoo, direcao, fkAeroporto, dia);', 'SELECT 1;');
PREPARE s_idx2 FROM @sql_idx2; EXECUTE s_idx2; DEALLOCATE PREPARE s_idx2;

SET @idx3 := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'aeroportoDirecao' AND INDEX_NAME = 'idx_ad_dia_voo_aero');
SET @sql_idx3 := IF(@idx3 = 0, 'CREATE INDEX idx_ad_dia_voo_aero ON aeroportoDirecao (dia, fkVoo, fkAeroporto, direcao);', 'SELECT 1;');
PREPARE s_idx3 FROM @sql_idx3; EXECUTE s_idx3; DEALLOCATE PREPARE s_idx3;

SET @idx4 := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'voo' AND INDEX_NAME = 'idx_voo_companhia_filtro');
SET @sql_idx4 := IF(@idx4 = 0, 'CREATE INDEX idx_voo_companhia_filtro ON voo (fkCompanhia, tipoVoo, qtdPassageiros, fkAviao);', 'SELECT 1;');
PREPARE s_idx4 FROM @sql_idx4; EXECUTE s_idx4; DEALLOCATE PREPARE s_idx4;

-- 2. Permissoes padrao do sistema
INSERT INTO permissao (nomePermissao)
SELECT 'Acessar Dashboard Rotas' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM permissao WHERE nomePermissao = 'Acessar Dashboard Rotas');

INSERT INTO permissao (nomePermissao)
SELECT 'Acessar Dashboard Operacoes' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM permissao WHERE nomePermissao = 'Acessar Dashboard Operacoes');

INSERT INTO permissao (nomePermissao)
SELECT 'Gerenciar Alertas Operacionais' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM permissao WHERE nomePermissao = 'Gerenciar Alertas Operacionais');

INSERT INTO permissao (nomePermissao)
SELECT 'Gerenciar Organizacao' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM permissao WHERE nomePermissao = 'Gerenciar Organizacao');

INSERT INTO permissao (nomePermissao)
SELECT 'Editar Usuario' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM permissao WHERE nomePermissao = 'Editar Usuario');

INSERT INTO permissao (nomePermissao)
SELECT 'Acessar Central Recomendacoes' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM permissao WHERE nomePermissao = 'Acessar Central Recomendacoes');

-- 3. Funcionalidades associadas as telas do front-end
INSERT INTO funcionalidade (nomeFuncionalidade)
SELECT 'Visualizar Dashboard Rotas' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM funcionalidade WHERE nomeFuncionalidade = 'Visualizar Dashboard Rotas');

INSERT INTO funcionalidade (nomeFuncionalidade)
SELECT 'Visualizar Dashboard Operacoes' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM funcionalidade WHERE nomeFuncionalidade = 'Visualizar Dashboard Operacoes');

INSERT INTO funcionalidade (nomeFuncionalidade)
SELECT 'Configurar Regras Alertas' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM funcionalidade WHERE nomeFuncionalidade = 'Configurar Regras Alertas');

INSERT INTO funcionalidade (nomeFuncionalidade)
SELECT 'Gerenciar Funcionarios e Cargos' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM funcionalidade WHERE nomeFuncionalidade = 'Gerenciar Funcionarios e Cargos');

INSERT INTO funcionalidade (nomeFuncionalidade)
SELECT 'Editar Informacoes Usuario' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM funcionalidade WHERE nomeFuncionalidade = 'Editar Informacoes Usuario');

INSERT INTO funcionalidade (nomeFuncionalidade)
SELECT 'Visualizar Central Recomendacoes' FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM funcionalidade WHERE nomeFuncionalidade = 'Visualizar Central Recomendacoes');

-- 4. Vinculo entre Funcionalidades e Permissoes (funcPermissao)
INSERT INTO funcPermissao (fkFuncionalidade, fkPermissao)
SELECT f.idFuncionalidade, p.idPermissao
FROM funcionalidade f
JOIN permissao p ON p.nomePermissao = 'Acessar Dashboard Rotas'
LEFT JOIN funcPermissao fp ON fp.fkFuncionalidade = f.idFuncionalidade AND fp.fkPermissao = p.idPermissao
WHERE f.nomeFuncionalidade = 'Visualizar Dashboard Rotas'
  AND fp.fkFuncionalidade IS NULL;

INSERT INTO funcPermissao (fkFuncionalidade, fkPermissao)
SELECT f.idFuncionalidade, p.idPermissao
FROM funcionalidade f
JOIN permissao p ON p.nomePermissao = 'Acessar Dashboard Operacoes'
LEFT JOIN funcPermissao fp ON fp.fkFuncionalidade = f.idFuncionalidade AND fp.fkPermissao = p.idPermissao
WHERE f.nomeFuncionalidade = 'Visualizar Dashboard Operacoes'
  AND fp.fkFuncionalidade IS NULL;

INSERT INTO funcPermissao (fkFuncionalidade, fkPermissao)
SELECT f.idFuncionalidade, p.idPermissao
FROM funcionalidade f
JOIN permissao p ON p.nomePermissao = 'Gerenciar Alertas Operacionais'
LEFT JOIN funcPermissao fp ON fp.fkFuncionalidade = f.idFuncionalidade AND fp.fkPermissao = p.idPermissao
WHERE f.nomeFuncionalidade = 'Configurar Regras Alertas'
  AND fp.fkFuncionalidade IS NULL;

INSERT INTO funcPermissao (fkFuncionalidade, fkPermissao)
SELECT f.idFuncionalidade, p.idPermissao
FROM funcionalidade f
JOIN permissao p ON p.nomePermissao = 'Gerenciar Organizacao'
LEFT JOIN funcPermissao fp ON fp.fkFuncionalidade = f.idFuncionalidade AND fp.fkPermissao = p.idPermissao
WHERE f.nomeFuncionalidade = 'Gerenciar Funcionarios e Cargos'
  AND fp.fkFuncionalidade IS NULL;

INSERT INTO funcPermissao (fkFuncionalidade, fkPermissao)
SELECT f.idFuncionalidade, p.idPermissao
FROM funcionalidade f
JOIN permissao p ON p.nomePermissao = 'Editar Usuario'
LEFT JOIN funcPermissao fp ON fp.fkFuncionalidade = f.idFuncionalidade AND fp.fkPermissao = p.idPermissao
WHERE f.nomeFuncionalidade = 'Editar Informacoes Usuario'
  AND fp.fkFuncionalidade IS NULL;

INSERT INTO funcPermissao (fkFuncionalidade, fkPermissao)
SELECT f.idFuncionalidade, p.idPermissao
FROM funcionalidade f
JOIN permissao p ON p.nomePermissao = 'Acessar Central Recomendacoes'
LEFT JOIN funcPermissao fp ON fp.fkFuncionalidade = f.idFuncionalidade AND fp.fkPermissao = p.idPermissao
WHERE f.nomeFuncionalidade = 'Visualizar Central Recomendacoes'
  AND fp.fkFuncionalidade IS NULL;

-- 5. Garante que toda companhia tenha um cargo 'Administrador'
INSERT INTO cargo (cargo, fkCompanhia)
SELECT 'Administrador', co.idCompanhia
FROM companhia co
WHERE NOT EXISTS (
  SELECT 1 FROM cargo c WHERE c.fkCompanhia = co.idCompanhia AND c.cargo = 'Administrador'
);

-- 6. Vincula TODAS as permissoes a TODOS os cargos 'Administrador'
INSERT INTO cargoPermissao (fkCargo, fkPermissao)
SELECT c.idCargo, p.idPermissao
FROM cargo c
CROSS JOIN permissao p
LEFT JOIN cargoPermissao cp ON cp.fkCargo = c.idCargo AND cp.fkPermissao = p.idPermissao
WHERE c.cargo = 'Administrador'
  AND cp.fkCargo IS NULL;

-- Garante a permissao 'Editar Usuario' (funcionalidade de Perfil) para todos os cargos exceto 'Padrao'
INSERT INTO cargoPermissao (fkCargo, fkPermissao)
SELECT c.idCargo, p.idPermissao
FROM cargo c
JOIN permissao p ON p.nomePermissao = 'Editar Usuario'
LEFT JOIN cargoPermissao cp ON cp.fkCargo = c.idCargo AND cp.fkPermissao = p.idPermissao
WHERE c.cargo NOT LIKE 'Padra%'
  AND cp.fkCargo IS NULL;

-- Permissoes operacionais padrao para Gestor de Operacoes Aereas
INSERT INTO cargoPermissao (fkCargo, fkPermissao)
SELECT c.idCargo, p.idPermissao
FROM cargo c
JOIN permissao p ON p.nomePermissao IN ('Acessar Dashboard Operacoes', 'Gerenciar Alertas Operacionais', 'Acessar Central Recomendacoes')
LEFT JOIN cargoPermissao cp ON cp.fkCargo = c.idCargo AND cp.fkPermissao = p.idPermissao
WHERE c.cargo = 'Gestor de Operacoes Aereas'
  AND cp.fkCargo IS NULL;

-- Permissoes analiticas padrao para Analista de Planejamento de Rotas
INSERT INTO cargoPermissao (fkCargo, fkPermissao)
SELECT c.idCargo, p.idPermissao
FROM cargo c
JOIN permissao p ON p.nomePermissao IN ('Acessar Dashboard Rotas', 'Acessar Central Recomendacoes')
LEFT JOIN cargoPermissao cp ON cp.fkCargo = c.idCargo AND cp.fkPermissao = p.idPermissao
WHERE c.cargo = 'Analista de Planejamento de Rotas'
  AND cp.fkCargo IS NULL;

-- 6b. Limpeza idempotente de permissoes e funcionalidades legadas/duplicadas
INSERT INTO funcPermissao (fkFuncionalidade, fkPermissao)
SELECT DISTINCT f_novo.idFuncionalidade, fp.fkPermissao
FROM funcPermissao fp
JOIN funcionalidade f_antigo ON f_antigo.idFuncionalidade = fp.fkFuncionalidade
JOIN funcionalidade f_novo ON f_novo.nomeFuncionalidade = CASE
  WHEN f_antigo.nomeFuncionalidade = 'Visualizar Dashboard de Rotas' THEN 'Visualizar Dashboard Rotas'
  WHEN f_antigo.nomeFuncionalidade IN ('Visualizar Dashboard de Operacoes', 'Visualizar Dashboard de Operações') THEN 'Visualizar Dashboard Operacoes'
  WHEN f_antigo.nomeFuncionalidade = 'Configurar Regras de Alertas' THEN 'Configurar Regras Alertas'
  WHEN f_antigo.nomeFuncionalidade IN ('Editar Informacoes de Usuario', 'Editar Informações de Usuário') THEN 'Editar Informacoes Usuario'
  WHEN f_antigo.nomeFuncionalidade IN ('Visualizar Central de Recomendacoes', 'Visualizar Central de Recomendações') THEN 'Visualizar Central Recomendacoes'
END
LEFT JOIN funcPermissao fp_existe
  ON fp_existe.fkFuncionalidade = f_novo.idFuncionalidade
 AND fp_existe.fkPermissao = fp.fkPermissao
WHERE fp_existe.fkFuncionalidade IS NULL;

INSERT INTO cargoPermissao (fkCargo, fkPermissao)
SELECT DISTINCT cp.fkCargo, p_novo.idPermissao
FROM cargoPermissao cp
JOIN permissao p_antiga ON p_antiga.idPermissao = cp.fkPermissao
JOIN permissao p_novo ON p_novo.nomePermissao = CASE
  WHEN p_antiga.nomePermissao = 'Acessar Dashboard de Rotas' THEN 'Acessar Dashboard Rotas'
  WHEN p_antiga.nomePermissao IN ('Acessar Dashboard de Operacoes', 'Acessar Dashboard de Operações') THEN 'Acessar Dashboard Operacoes'
  WHEN p_antiga.nomePermissao IN ('Acessar Central de Recomendacoes', 'Acessar Central de Recomendações') THEN 'Acessar Central Recomendacoes'
END
LEFT JOIN cargoPermissao cp_existe
  ON cp_existe.fkCargo = cp.fkCargo
 AND cp_existe.fkPermissao = p_novo.idPermissao
WHERE cp_existe.fkCargo IS NULL;

INSERT INTO cargoPermissao (fkCargo, fkPermissao)
SELECT DISTINCT cp.fkCargo, p_org.idPermissao
FROM cargoPermissao cp
JOIN permissao p_legada ON p_legada.idPermissao = cp.fkPermissao
JOIN funcPermissao fp ON fp.fkPermissao = p_legada.idPermissao
JOIN funcionalidade f ON f.idFuncionalidade = fp.fkFuncionalidade
JOIN permissao p_org ON p_org.nomePermissao = 'Gerenciar Organizacao'
LEFT JOIN cargoPermissao cp_existe
  ON cp_existe.fkCargo = cp.fkCargo
 AND cp_existe.fkPermissao = p_org.idPermissao
WHERE p_legada.nomePermissao IN ('Adicionar Usuario', 'Adicionar Usuário', 'Excluir Usuario', 'Excluir Usuário', 'Gerenciar Cargos')
  AND f.nomeFuncionalidade IN ('Gerenciar Funcionarios e Cargos', 'Gerenciar Funcionários e Cargos')
  AND cp_existe.fkCargo IS NULL;

DELETE fp FROM funcPermissao fp
JOIN funcionalidade f ON f.idFuncionalidade = fp.fkFuncionalidade
WHERE fp.fkFuncionalidade > 0
  AND fp.fkPermissao > 0
  AND f.nomeFuncionalidade IN (
    'Visualizar Dashboard de Rotas',
    'Visualizar Dashboard de Operacoes', 'Visualizar Dashboard de Operações',
    'Configurar Regras de Alertas',
    'Editar Informacoes de Usuario', 'Editar Informações de Usuário',
    'Visualizar Central de Recomendacoes', 'Visualizar Central de Recomendações',
    'Acessar Dashboard',
    'Exportar Relatorios', 'Exportar Relatórios',
    'Visualizar Graficos de Ocupacao', 'Visualizar Gráficos de Ocupação',
    'Configuracoes Avancadas', 'Configurações Avançadas'
  );

DELETE FROM funcionalidade
WHERE idFuncionalidade > 0
  AND nomeFuncionalidade IN (
    'Visualizar Dashboard de Rotas',
    'Visualizar Dashboard de Operacoes', 'Visualizar Dashboard de Operações',
    'Configurar Regras de Alertas',
    'Editar Informacoes de Usuario', 'Editar Informações de Usuário',
    'Visualizar Central de Recomendacoes', 'Visualizar Central de Recomendações',
    'Acessar Dashboard',
    'Exportar Relatorios', 'Exportar Relatórios',
    'Visualizar Graficos de Ocupacao', 'Visualizar Gráficos de Ocupação',
    'Configuracoes Avancadas', 'Configurações Avançadas'
  );

DELETE fp FROM funcPermissao fp
JOIN permissao p ON p.idPermissao = fp.fkPermissao
WHERE fp.fkFuncionalidade > 0
  AND fp.fkPermissao > 0
  AND p.nomePermissao IN (
    'Acessar Dashboard de Rotas',
    'Acessar Dashboard de Operacoes', 'Acessar Dashboard de Operações',
    'Acessar Central de Recomendacoes', 'Acessar Central de Recomendações',
    'Adicionar Usuario', 'Adicionar Usuário',
    'Excluir Usuario', 'Excluir Usuário',
    'Gerenciar Cargos'
  );

DELETE cp FROM cargoPermissao cp
JOIN permissao p ON p.idPermissao = cp.fkPermissao
WHERE cp.fkCargo > 0
  AND cp.fkPermissao > 0
  AND p.nomePermissao IN (
    'Acessar Dashboard de Rotas',
    'Acessar Dashboard de Operacoes', 'Acessar Dashboard de Operações',
    'Acessar Central de Recomendacoes', 'Acessar Central de Recomendações',
    'Adicionar Usuario', 'Adicionar Usuário',
    'Excluir Usuario', 'Excluir Usuário',
    'Gerenciar Cargos'
  );

DELETE FROM permissao
WHERE idPermissao > 0
  AND nomePermissao IN (
    'Acessar Dashboard de Rotas',
    'Acessar Dashboard de Operacoes', 'Acessar Dashboard de Operações',
    'Acessar Central de Recomendacoes', 'Acessar Central de Recomendações',
    'Adicionar Usuario', 'Adicionar Usuário',
    'Excluir Usuario', 'Excluir Usuário',
    'Gerenciar Cargos'
  );

UPDATE funcionalidade
SET nomeFuncionalidade = 'Gerenciar Funcionarios e Cargos'
WHERE idFuncionalidade > 0
  AND nomeFuncionalidade = 'Gerenciar Funcionarios e Cargos';

UPDATE permissao
SET nomePermissao = 'Gerenciar Organizacao'
WHERE idPermissao > 0
  AND nomePermissao = 'Gerenciar Organizacao';

UPDATE permissao
SET nomePermissao = 'Editar Usuario'
WHERE idPermissao > 0
  AND nomePermissao = 'Editar Usuario';

-- 7. Se alguma companhia nao tem nenhum usuario com cargo Administrador,
--    promove o primeiro usuario cadastrado para Administrador
UPDATE usuario u
JOIN (
  SELECT u2.fkCompanhia, MIN(u2.idUsuario) AS primeiroId
  FROM usuario u2
  GROUP BY u2.fkCompanhia
) primeiro ON primeiro.primeiroId = u.idUsuario
JOIN cargo c_admin ON c_admin.fkCompanhia = u.fkCompanhia AND c_admin.cargo = 'Administrador'
LEFT JOIN (
  SELECT DISTINCT u3.fkCompanhia
  FROM usuario u3
  JOIN cargo c3 ON c3.idCargo = u3.fkCargo
  WHERE c3.cargo = 'Administrador'
) ja_tem ON ja_tem.fkCompanhia = u.fkCompanhia
SET u.fkCargo = c_admin.idCargo
WHERE ja_tem.fkCompanhia IS NULL;

-- 8. Preenche ICAO nos aeroportos ja cadastrados (sem precisar reimportar)
UPDATE aeroporto
SET icao = CASE
  WHEN UPPER(nomeAeroporto) LIKE '%GUARULHOS%' OR UPPER(nomeAeroporto) LIKE '%FRANCO MONTORO%' THEN 'SBGR'
  WHEN UPPER(nomeAeroporto) LIKE '%GALEAO%' OR UPPER(nomeAeroporto) LIKE '%ANTONIO CARLOS JOBIM%' THEN 'SBGL'
  WHEN UPPER(nomeAeroporto) LIKE '%CONGONHAS%' THEN 'SBSP'
  WHEN UPPER(nomeAeroporto) LIKE '%VIRACOPOS%' THEN 'SBKP'
  WHEN UPPER(nomeAeroporto) LIKE '%JUSCELINO KUBITSCHEK%' OR UPPER(municipio) LIKE 'BRASILIA%' THEN 'SBBR'
  WHEN UPPER(nomeAeroporto) LIKE '%CONFINS%' OR UPPER(nomeAeroporto) LIKE '%TANCREDO NEVES%' THEN 'SBCF'
  WHEN UPPER(nomeAeroporto) LIKE '%SANTOS DUMONT%' THEN 'SBRJ'
  WHEN UPPER(nomeAeroporto) LIKE '%SALVADOR%' OR UPPER(nomeAeroporto) LIKE '%LUIS EDUARDO MAGALHAES%' THEN 'SBSV'
  WHEN UPPER(nomeAeroporto) LIKE '%GUARARAPES%' OR UPPER(municipio) LIKE 'RECIFE%' THEN 'SBRF'
  WHEN UPPER(nomeAeroporto) LIKE '%PINTO MARTINS%' OR UPPER(municipio) LIKE 'FORTALEZA%' THEN 'SBFZ'
  WHEN UPPER(nomeAeroporto) LIKE '%SALGADO FILHO%' OR UPPER(municipio) LIKE 'PORTO ALEGRE%' THEN 'SBPA'
  WHEN UPPER(nomeAeroporto) LIKE '%AFONSO PENA%' THEN 'SBCT'
  WHEN UPPER(nomeAeroporto) LIKE '%HERCILIO LUZ%' OR UPPER(municipio) LIKE 'FLORIANOPOLIS%' THEN 'SBFL'
  WHEN UPPER(nomeAeroporto) LIKE '%EURICO DE AGUIAR SALLES%' OR UPPER(municipio) LIKE 'VITORIA%' THEN 'SBVT'
  WHEN UPPER(nomeAeroporto) LIKE '%EDUARDO GOMES%' OR UPPER(municipio) LIKE 'MANAUS%' THEN 'SBEG'
  WHEN UPPER(nomeAeroporto) LIKE '%VAL DE CANS%' OR UPPER(municipio) LIKE 'BELEM%' THEN 'SBBE'
  WHEN UPPER(nomeAeroporto) LIKE '%SANTA GENOVEVA%' OR UPPER(municipio) LIKE 'GOIANIA%' THEN 'SBGO'
  WHEN UPPER(nomeAeroporto) LIKE '%MARECHAL RONDON%' OR UPPER(municipio) LIKE 'CUIABA%' THEN 'SBCY'
  WHEN UPPER(nomeAeroporto) LIKE '%ALUIZIO ALVES%' OR UPPER(nomeAeroporto) LIKE '%SAO GONCALO DO AMARANTE%' THEN 'SBSG'
  WHEN UPPER(nomeAeroporto) LIKE '%ZUMBI DOS PALMARES%' OR UPPER(municipio) LIKE 'MACEIO%' THEN 'SBMO'
  WHEN UPPER(nomeAeroporto) LIKE '%CATARATAS%' OR UPPER(municipio) LIKE 'FOZ DO IGUACU%' THEN 'SBFI'
  WHEN UPPER(nomeAeroporto) LIKE '%VICTOR KONDER%' OR UPPER(municipio) LIKE 'NAVEGANTES%' THEN 'SBNF'
  WHEN UPPER(nomeAeroporto) LIKE '%PORTO SEGURO%' THEN 'SBPS'
  WHEN UPPER(nomeAeroporto) LIKE '%CUNHA MACHADO%' OR UPPER(municipio) LIKE 'SAO LUIS%' THEN 'SBSL'
  WHEN UPPER(nomeAeroporto) LIKE '%CASTRO PINTO%' OR UPPER(municipio) LIKE 'JOAO PESSOA%' THEN 'SBJP'
  WHEN UPPER(nomeAeroporto) LIKE '%PETRONIO PORTELLA%' OR UPPER(municipio) LIKE 'TERESINA%' THEN 'SBTE'
  WHEN UPPER(nomeAeroporto) LIKE '%SANTA MARIA%' AND UPPER(uf) = 'SE' THEN 'SBAR'
  WHEN UPPER(municipio) LIKE 'CAMPO GRANDE%' AND UPPER(uf) = 'MS' THEN 'SBCG'
  WHEN UPPER(nomeAeroporto) LIKE '%JOSE RICHA%' OR UPPER(municipio) LIKE 'LONDRINA%' THEN 'SBLO'
  WHEN UPPER(nomeAeroporto) LIKE '%LEITE LOPES%' OR UPPER(municipio) LIKE 'RIBEIRAO PRETO%' THEN 'SBRP'
  WHEN UPPER(nomeAeroporto) LIKE '%CESAR BOMBONATO%' OR UPPER(municipio) LIKE 'UBERLANDIA%' THEN 'SBUL'
  WHEN UPPER(nomeAeroporto) LIKE '%PAMPULHA%' THEN 'SBBH'
  WHEN UPPER(nomeAeroporto) LIKE '%BACACHERI%' THEN 'SBBI'
  WHEN UPPER(nomeAeroporto) LIKE '%CAMPO DE MARTE%' THEN 'SBMT'
  WHEN UPPER(nomeAeroporto) LIKE '%JACAREPAGUA%' THEN 'SBJR'
  ELSE icao
END
WHERE idAeroporto > 0
  AND (icao IS NULL OR icao = '');
