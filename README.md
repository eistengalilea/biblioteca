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
