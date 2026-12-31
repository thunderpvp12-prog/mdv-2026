/**
 * CONFIGURAÇÕES DO BOLÃO — MEGA DA VIRADA
 * (Nenhuma senha fica aqui: tanto o login do grupo quanto o Admin são validados direto no servidor.)
 */
window.BOLAO_CONFIG = {
  TITLE: 'Bolão Mega da Virada 2026',
  SUBTITLE: 'Escolha seus 8 jogos, acompanhe o PIX da galera e confira o resultado ao vivo no topo.',

  // URL do Web App do Google Apps Script (Google Sheets ao vivo)
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbz4FPYf-rFhKRPyZxWrRIHF8klJlO_i3Ji11-SVFutvqLPta7w3Om2cyGBxPX-VlOE/exec',

  // Regras do bolão (Tabela Caixa atual: R$ 6,00 por jogo de 6 dezenas -> 8 jogos = R$ 48,00)
  QUOTA_VALUE: 48,
  GAME_PRICE: 6,
  GAMES_PER_PERSON: 8,
  NUMBERS_PER_GAME: 6,
  LOCK_SUBMITTED_BETS: true, // bloqueia edição após o participante enviar suas apostas

  // Chave PIX exibida com botão "Copiar PIX"
  PIX_KEY: '46739253862',
  PIX_RECEIVER: 'Organizador do Bolão',

  // Comprovante oficial dos recibos da Caixa (link do Google Drive, PDF hospedado ou arquivo no repo ex.: 'comprovante.pdf')
  PROOF_DOC_URL: '',
  PROOF_DOC_NOTE: '',

  DRAW_DATETIME: '2026-12-31T20:00:00-03:00',
  AUTO_REFRESH_SECONDS: 90
};
