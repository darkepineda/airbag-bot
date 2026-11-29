const http = require('http');

// Evitar bloqueos de certificados SSL en entornos restringidos
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

// ==========================================
// CONFIGURACIÓN DEL BOT
// ==========================================
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '9143813393:AAG3YyUtXMxN4Afr8h3TXY0h-yVs6dtdRBo';
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '1959755841';
const EVENT_URL = 'https://www.allaccess.com.ar/event/airbag';
const CHECK_INTERVAL_MS = 30 * 1000; // 30 segundos
const PORT = process.env.PORT || 3000;

let checkCount = 0;
let lastCheckTime = 'Aún no iniciado';
let lastStatus = 'Iniciando...';

// ==========================================
// SERVIDOR WEB (Para que la nube lo mantenga vivo)
// ==========================================
const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
        name: 'Bot Airbag River 24/7',
        status: 'ACTIVO Y VIGILANDO',
        checksRealizados: checkCount,
        ultimoChequeo: lastCheckTime,
        ultimoEstadoAllAccess: lastStatus,
        urlEvento: EVENT_URL
    }, null, 2));
});

server.listen(PORT, () => {
    console.log(`[Servidor] Escuchando en el puerto ${PORT}`);
    console.log(`[Bot] Monitoreando AllAccess cada 30 segundos 24/7...`);
});

// ==========================================
// FUNCIÓN PARA ENVIAR TELEGRAM
// ==========================================
async function sendTelegram(message) {
    try {
        const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: TELEGRAM_CHAT_ID,
                text: message,
                parse_mode: 'HTML'
            })
        });
        const data = await res.json();
        if (data.ok) {
            console.log('[Telegram] Alerta enviada con éxito.');
        } else {
            console.error('[Telegram] Error al enviar:', data.description);
        }
    } catch (err) {
        console.error('[Telegram] Excepción:', err.message);
    }
}

// ==========================================
// CONSULTAR ALLACCESS
// ==========================================
async function checkAllAccess() {
    checkCount++;
    const now = new Date().toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' });
    lastCheckTime = now;

    try {
        const response = await fetch(EVENT_URL, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8'
            }
        });

        if (!response.ok) {
            lastStatus = `HTTP Error ${response.status}`;
            console.log(`[${now}] [#${checkCount}] Aviso: Error HTTP ${response.status}`);
            return;
        }

        const html = await response.text();

        // Buscar flags de estado en el JSON interno de AllAccess
        const mStatus = html.match(/"salesStatus"\s*:\s*"([^"]+)"/);
        const mAvail = html.match(/"available"\s*:\s*(true|false)/);

        const salesStatus = mStatus ? mStatus[1] : null;
        const available = mAvail ? mAvail[1] === 'true' : null;

        const hasTickets = (available === true) || (salesStatus && salesStatus !== 'SOLD_OUT');

        if (!hasTickets) {
            lastStatus = `AGOTADO (${salesStatus || 'SOLD_OUT'})`;
            console.log(`[${now}] [#${checkCount}] Estado: AGOTADO (${salesStatus || 'SOLD_OUT'}) - Vigilando...`);
        } else {
            lastStatus = `¡¡¡DISPONIBLE!!! (${salesStatus}, available: ${available})`;
            console.log(`\n🚨🚨🚨 [${now}] ¡¡¡ENTRADAS DETECTADAS EN ALLACCESS!!! 🚨🚨🚨`);
            console.log(`Estado: ${lastStatus}`);

            const alertMsg = `🚨 <b>¡¡¡HAY ENTRADAS PARA AIRBAG EN RIVER!!!</b>\n\n`
                + `El estado cambió a disponible en AllAccess.\n\n`
                + `👉 <a href="${EVENT_URL}">HACER CLIC AQUÍ PARA COMPRAR URGENTE</a>`;

            await sendTelegram(alertMsg);

            // Pausa de 60 segundos tras notificar para no saturar
            await new Promise(r => setTimeout(r, 60000));
        }
    } catch (err) {
        lastStatus = `Error: ${err.message}`;
        console.log(`[${now}] [#${checkCount}] Error temporal: ${err.message}`);
    }
}

// Iniciar monitoreo continuo
checkAllAccess();
setInterval(checkAllAccess, CHECK_INTERVAL_MS);
