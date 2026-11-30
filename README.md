# Brecha — shooter de portales

Shooter 3D en primera persona para el navegador, hecho con [Three.js](https://threejs.org/).
Sobreviví oleadas de enemigos en una arena usando dos portales enlazados: vos, tus balas
y los enemigos pueden atravesarlos.

## Cómo jugar

No hay paso de compilación. Hace falta servir la carpeta por HTTP (los módulos ES no cargan con `file://`):

```bash
python3 -m http.server 8000
# abrir http://localhost:8000
```

También funciona tal cual en GitHub Pages.

## Controles

| Tecla | Acción |
| --- | --- |
| `W` `A` `S` `D` | Moverse |
| Mouse | Apuntar |
| `Espacio` / `Shift` | Saltar / correr |
| Clic izquierdo | Disparar |
| `R` | Recargar |
| `1` `2` o rueda | Cambiar de arma (fusil de pulsos / escopeta) |
| `Q` / `E` | Colocar portal violeta / verde |
| Clic derecho | Colocar el portal que toca (alterna) |
| `F` | Cerrar los portales |
| `Esc` | Pausa |

## Mecánica de portales

- Los portales se colocan en paredes con espacio suficiente; cerca del suelo se apoyan solos para entrar caminando.
- A través de cada portal se ve en tiempo real lo que hay del otro lado.
- El jugador conserva la velocidad al cruzar.
- Los disparos atraviesan portales; una baja conseguida así vale ×1,5.
- Los enemigos de tierra usan los portales como atajo si les conviene.
- Los proyectiles de los drones que cruzan un portal pasan a dañar enemigos.
- Las plataformas altas de las esquinas (con suministros) solo se alcanzan con portales.

## Estructura

- `index.html`, `style.css` — página y HUD
- `src/main.js` — jugador, armas, oleadas y bucle principal
- `src/portals.js` — colocación, render y transformaciones de portales
- `src/enemies.js` — enemigos, proyectiles y búsqueda de camino
- `src/world.js` — nivel y colisiones
- `src/audio.js` — sonidos sintetizados
- `vendor/` — Three.js r170 (licencia MIT)
