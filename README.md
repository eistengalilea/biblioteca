# Mi Biblioteca

Catálogo personal de libros y lecturas, inspirado en Koha pero mucho más sencillo. Es una sola página web: no necesita servidor, base de datos ni cuentas.

**Abrir la app:** https://eistengalilea.github.io/biblioteca/

## Funciones

- Catálogo con vista de **estantería** (lomos con el color de cada portada), portadas o lista.
- **Carrusel** con los 5 últimos libros añadidos.
- Alta por **ISBN** o por título, con datos y portadas de Open Library y Google Books.
- Seguimiento de lectura: estado, fechas, página actual, valoración y notas.
- Préstamos con avisos de vencidos e historial.
- Estadísticas y reto anual de lectura.
- Tejuelos para imprimir.
- Exportar e importar (JSON, CSV y exportación de Goodreads).

## Biblioteca, vinilos, juegos y futuras compras

- **Pantalla de inicio**: al abrir la app eliges qué ver: Biblioteca, Vinilos, Juegos o Futuras compras. La barra de secciones (bajo la cabecera) y el título de la app llevan siempre de vuelta.
- **Añadir**: el botón «+ Añadir» (y 📷) pregunta primero qué es (libro, vinilo o juego) y si **lo tienes** o es una **futura compra**. Según eso va a su estantería o a la lista de compras. En el formulario se puede cambiar con los botones de arriba.
- **Vinilos**: cajón de discos con separadores A–Z (por artista, sin «The/Los/El…»), al pasar por encima sale el disco. También vista de portadas y lista. Campos: artista, sello, formato (LP, doble LP, EP, single 7"…), velocidad, estado del disco (escala Goldmine) y canciones. Búsqueda automática por código de barras, nº de catálogo, artista y título o **foto de la portada** en **MusicBrainz**, **Deezer**, **Apple Music** y, con tu token personal gratuito (👤 Cuenta), **Discogs**.
- **Juegos**: cajas en baldas (el tamaño depende del tipo: mesa, cartas, rol, puzle, videojuego…), con jugadores, duración y edad, y un filtro «¿Cuántos jugáis?». Tres formas de rellenarlo: **código de barras** (Wikidata, Open Products Facts y, con la función «catalogos», UPCitemdb), **foto de la portada** (la app lee el texto de la portada con OCR en el propio dispositivo, probando varias tipografías y tratamientos de imagen en seis idiomas, y busca el título; la foto puede quedarse como portada) o **nombre** (Wikidata, Wikipedia y, opcionalmente, BoardGameGeek).
- **BoardGameGeek (opcional)**: desde 2025 su API exige registrarse. Si quieres usarla, pide un token en boardgamegeek.com (Applications), y en Supabase › Edge Functions › Secrets añade `BGG_TOKEN` con ese valor. La función «catalogos» lo usa con `?bgg=nombre`; UPCitemdb con `?ean=código` (100 consultas al día, sin clave).
- **Préstamos**: se pueden prestar libros, vinilos y juegos (botón «📤 Prestar» en la ficha). Cada estantería tiene el filtro «📤 Prestados» y un botón para ver sus préstamos; la sección «Préstamos» de la barra reúne todo, con filtro por tipo, y avisa de los vencidos.
- **Futuras compras**: tarjetas agrupadas por prioridad (alta, media, baja) con precio aproximado, enlace a la tienda y total estimado. El botón **«✓ Comprado»** lo pasa solo a su estantería (si ya tenías ese mismo código, suma un ejemplar).

## Escanear el ISBN con la cámara

Pulsa 📷 (en la cabecera o junto al campo ISBN) y apunta al código de barras de la contracubierta. Al leerlo, la app rellena el ISBN y busca los datos y la portada.

- Lector: ZXing (zxing-wasm, desde jsDelivr) en todos los dispositivos, más `BarcodeDetector` nativo donde exista. Analiza la franja de la guía, la misma franja con realce de nitidez y la imagen entera. Vídeo a 1080p, enfoque continuo, zoom y linterna si el dispositivo los ofrece. Necesita https y permiso de cámara.
- **📸 Hacer foto del código**: abre la cámara del sistema (enfoca sola) y lee la foto. Es lo más fiable en iPhone.
- Sólo acepta un EAN-13 que empiece por 978 o 979 con el dígito de control correcto.

## Ebooks: archivo o enlace

Cuando el formato es **Ebook**, el formulario muestra «Enlace de descarga» y «📎 Subir archivo» (EPUB, PDF, MOBI, AZW3…, hasta 50 MB). El archivo se guarda en **Supabase Storage**, en un bucket privado `ebooks`, dentro de una carpeta con tu id de usuario: solo tú puedes descargarlo (la ficha usa un enlace firmado de 5 minutos). La ficha muestra «⬇ Descargar ebook» y «🔗 Abrir enlace».

### Prepararlo (una vez)

En Supabase → **SQL Editor**, ejecuta:

```sql
insert into storage.buckets (id, name, public, file_size_limit)
values ('ebooks', 'ebooks', false, 52428800)
on conflict (id) do nothing;

create policy "ebooks: ver los míos" on storage.objects for select to authenticated
  using (bucket_id = 'ebooks' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "ebooks: subir a mi carpeta" on storage.objects for insert to authenticated
  with check (bucket_id = 'ebooks' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "ebooks: cambiar los míos" on storage.objects for update to authenticated
  using (bucket_id = 'ebooks' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "ebooks: borrar los míos" on storage.objects for delete to authenticated
  using (bucket_id = 'ebooks' and (storage.foldername(name))[1] = auth.uid()::text);
```

En 👤 Cuenta aparece «🟢 Archivos de ebooks: listos». El plan gratuito de Supabase incluye 1 GB de almacenamiento.

## Ejemplares

Un libro (un ISBN) es un solo registro. Si guardas un ISBN que ya existe, la app avisa y, si aceptas, suma un ejemplar a ese registro en vez de duplicarlo: la ficha muestra «N ejemplares de este libro» y el lomo, la portada y la lista llevan la marca ×N. Los registros repetidos de antes se pueden unir en 👤 Cuenta → «Unir libros repetidos».

## Catálogos portugueses y universitarios (Z39.50)

Un navegador no puede hablar Z39.50 (es un protocolo TCP, no web) y los catálogos de la BNP no permiten consultas desde otras webs. Por eso hay una pequeña **función de Supabase** que hace de puente: [`supabase/functions/catalogos/index.ts`](supabase/functions/catalogos/index.ts).

Consulta en paralelo (máx. 7 s cada uno):

| Catálogo | Acceso |
|---|---|
| Biblioteca Nacional de Portugal | URN HTTP (UNIMARC/XML) |
| PORBASE (catálogo colectivo portugués) | URN HTTP (UNIMARC/XML) |
| Rede de Bibliotecas de Lisboa | Z39.50 `z3950.cm-lisboa.pt:210/rbml` |
| Universidade do Porto | Z39.50 `catalogo.up.pt:9991/UPB01` |
| Universidade de Aveiro | Z39.50 `193.137.169.82:9909/BUA01` |
| Universidade de Coimbra | Z39.50 `webopac.sib.uc.pt:210/INNOPAC` (MARC) |
| Universidade Católica (Lisboa) | Z39.50 `hip.lisboa.ucp.pt:210/BUJP` |
| ISEG (Universidade de Lisboa) | Z39.50 `193.136.163.70:210/KOHA` |

Servidores tomados de la lista oficial de la BNP (zzz.porbase.org). Para añadir otro, añade una línea a `TARGETS` (host, puerto, base de datos, `unimarc` o `usmarc`).

Recoge título, autor (forma «Apellidos, Nombre»), editorial, año, páginas, idioma, materias y **CDU** (UNIMARC 675 / MARC 080), que la app convierte a la tabla simplificada.

### Instalarla (una vez, ~2 minutos)

1. Abre tu proyecto en supabase.com → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Nombre: `catalogos`. Borra el código de ejemplo y pega el contenido de `supabase/functions/catalogos/index.ts`.
3. Pulsa **Deploy function**. Deja activada la verificación JWT: la app llama con tu sesión.
4. En la app, 👤 Cuenta → «Búsqueda por ISBN» debe mostrar 🟢.

Con la CLI: `supabase functions deploy catalogos`.

Si la función no está instalada, la app sigue funcionando con las demás fuentes.

## Materias (CDU) e idiomas

- **Género / materia** es un desplegable con la *Tabla simplificada da CDU para as bibliotecas escolares galegas* (act. 10-01-2025), en castellano y agrupada por clase (0 a 9; la 4 está vacía). Se guarda como «número + materia», p. ej. `82-N Narrativa`. Al buscar un ISBN se propone la materia a partir de las categorías de las fuentes. Los géneros antiguos se convierten a la CDU cuando se reconocen; el texto anterior pasa a etiquetas.
- **Idioma** es un desplegable con código BCP-47: `es-ES` Español (España), `pt-PT` Português (Portugal), `pt-BR`, `es-419`, gl, ca, eu, en, fr, de, it… Los códigos `es`/`pt` de las fuentes se guardan como `es-ES`/`pt-PT`.

## Fuentes de la búsqueda por ISBN

Google Books, Open Library (dos índices), Biblioteca Nacional de España (SRU), BnF (SRU), Deutsche Nationalbibliothek (SRU) y Crossref, en paralelo. Cada dato se toma de la primera fuente que lo tenga. Google Books sin clave comparte un cupo diario; en 👤 Cuenta se puede poner una clave propia (opcional).

### Estructura del ISBN

ISBN-13 = código EAN-13 del libro: `978 | 84 | 376049 | 4 | 7` → prefijo EAN (978/979) · grupo de registro (país o idioma: 84 España, 972/989 Portugal, 85/65 Brasil, 0/1 inglés…) · editorial · título · dígito de control.

- Control ISBN-13: multiplica las 12 primeras cifras por 1, 3, 1, 3…; control = (10 − suma mod 10) mod 10.
- ISBN-10 (libros anteriores a 2007): control con pesos 10…2, módulo 11 (10 se escribe X). Se convierte a ISBN-13 con "978" + 9 primeras cifras + nuevo control.

## iPhone y iPad

1. Abre la dirección de arriba en **Safari**.
2. Pulsa **Compartir → Añadir a pantalla de inicio**.
3. Ábrela desde el icono: funciona como una app y también sin conexión (salvo la búsqueda por ISBN y las portadas).

## Cuentas y sincronización

La app pide **abrir sesión** (o crear una cuenta) antes de mostrar los libros. Cada cuenta guarda su biblioteca en un servidor de [Supabase](https://supabase.com) y se sincroniza sola entre el iPhone, el iPad y el ordenador:

- Los cambios se guardan al momento en el dispositivo y se envían al servidor unos segundos después. Si no hay conexión, se envían cuando vuelve.
- Si editas en dos dispositivos a la vez, se combinan: gana la versión más reciente de cada libro, y los borrados se respetan.
- Al **cerrar sesión**, los libros desaparecen de ese dispositivo hasta que vuelvas a entrar.
- Seguridad: con las reglas de la tabla `bibliotecas` (Row Level Security) cada cuenta solo puede leer y escribir su propia biblioteca. La *publishable key* que va en la app es pública por diseño.

También puedes exportar una copia (JSON o CSV) e importarla desde **👤 Cuenta**.
