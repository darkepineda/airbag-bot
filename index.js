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

// SECTOR ESPECÍFICO QUE BUSCAS:
// Si está en 'CAMPO', solo te alertará cuando haya Campo General o Campo.
// Si lo dejas vacío '', te alertará para cualquier sector.
const TARGET_SECTOR = (process.env.TARGET_SECTOR || 'CAMPO').toUpperCase();

let checkCount = 0;
let lastCheckTime = 'Aún no iniciado';
let lastStatus = 'Iniciando...';
let currentlyAvailableSectors = [];

// ==========================================
// SERVIDOR WEB (Para que la nube lo mantenga vivo)
// ==========================================
const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
        name: 'Bot Airbag River 24/7 (Filtro por Sector)',
        status: 'ACTIVO Y VIGILANDO',
        sectorBuscado: TARGET_SECTOR || 'TODOS',
        sectoresConEntradasAhora: currentlyAvailableSectors,
        checksRealizados: checkCount,
        ultimoChequeo: lastCheckTime,
        ultimoEstadoAllAccess: lastStatus,
        urlEvento: EVENT_URL
    }, null, 2));
});

server.listen(PORT, () => {
    console.log(`[Servidor] Escuchando en el puerto ${PORT}`);
    console.log(`[Bot] Buscando específicamente entradas para: "${TARGET_SECTOR}"`);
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
// EXTRAER SECTORES DISPONIBLES DEL HTML
// ==========================================
function parseAvailableSectors(html) {
    const list = [];
    const start = html.indexOf('"sectors":[');
    const chartIdx = html.indexOf('}],"chartURL"', start);

    if (start !== -1 && chartIdx !== -1) {
        try {
            const jsonStr = html.substring(start + 10, chartIdx + 2);
            const sectors = JSON.parse(jsonStr);

            for (const s of sectors) {
                const availRates = (s.rates || []).filter(r => r.available === true || (r.availability && r.availability > 0));
                if (availRates.length > 0) {
                    const price = availRates[0].price;
                    const totalCupos = availRates.reduce((acc, r) => acc + (r.availability || 0), 0);
                    list.push({
                        name: s.name,
                        price: price,
                        cupos: totalCupos
                    });
                }
            }
        } catch (e) {
            // Error de parseo json
        }
    }
    return list;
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
        const availableSectors = parseAvailableSectors(html);
        currentlyAvailableSectors = availableSectors.map(s => `${s.name} ($${s.price})`);

        if (availableSectors.length === 0) {
            lastStatus = 'AGOTADO TOTAL (Sin sectores disponibles)';
            console.log(`[${now}] [#${checkCount}] Estado: TODO AGOTADO - Vigilando...`);
            return;
        }

        // Hay sectores disponibles. Verificamos si alguno coincide con el que busca el usuario (ej: CAMPO)
        const matchingSectors = availableSectors.filter(s => {
            if (!TARGET_SECTOR) return true; // Si no hay filtro, alerta de cualquier sector
            return s.name.toUpperCase().includes(TARGET_SECTOR);
        });

        if (matchingSectors.length === 0) {
            // Hay entradas pero son de otro sector (ej: Platea $120.000)
            const otros = availableSectors.map(s => `${s.name} ($${s.price})`).join(', ');
            lastStatus = `Hay entradas pero no de ${TARGET_SECTOR}: ${otros}`;
            console.log(`[${now}] [#${checkCount}] Aviso: Hay entradas disponibles pero NO de ${TARGET_SECTOR} (${otros}) - Esperando ${TARGET_SECTOR}...`);
            return;
        }

        // ¡¡¡SE ENCONTRÓ EL SECTOR DESEADO (CAMPO GENERAL)!!!
        lastStatus = `¡¡¡${TARGET_SECTOR} DISPONIBLE!!!`;
        console.log(`\n🚨🚨🚨 [${now}] ¡¡¡ENTRADAS DE ${TARGET_SECTOR} DISPONIBLES EN ALLACCESS!!! 🚨🚨🚨`);

        let sectorsDetails = matchingSectors.map(s => `• <b>${s.name}</b>: $${s.price} (Cupos detectados: ${s.cupos || 'Disponibles'})`).join('\n');

        const alertMsg = `🚨 <b>¡¡¡HAY ENTRADAS PARA ${TARGET_SECTOR} EN RIVER!!!</b>\n\n`
            + `¡Se acaban de habilitar las entradas que buscabas!\n\n`
            + `<b>Sectores disponibles:</b>\n${sectorsDetails}\n\n`
            + `👉 <a href="${EVENT_URL}">HACER CLIC AQUÍ PARA COMPRAR URGENTE</a>`;

        await sendTelegram(alertMsg);

        // Pausa de 60 segundos tras notificar para no saturar
        await new Promise(r => setTimeout(r, 60000));

    } catch (err) {
        lastStatus = `Error: ${err.message}`;
        console.log(`[${now}] [#${checkCount}] Error temporal: ${err.message}`);
    }
}

// Iniciar monitoreo continuo
checkAllAccess();
setInterval(checkAllAccess, CHECK_INTERVAL_MS);
