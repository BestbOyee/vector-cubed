import * as THREE from 'three';
import { BlendFunction, Effect } from 'postprocessing';

/**
 * Custom effects for the pmndrs `postprocessing` chain.
 *
 * The library merges every effect in an EffectPass into one uber-shader, so
 * these are written as `mainImage` snippets rather than standalone passes. Each
 * keeps the uniforms the old three.js passes used, so the flight loop, the
 * settings screen and the volcanic heat sources did not need new plumbing.
 *
 * Conventions: `inputColor` is the previous effect's output, `inputBuffer` is
 * the pass's original image (used for multi-tap effects like the boost smear),
 * `resolution` is supplied by the library and `uv` is the screen coordinate.
 */

class MotionBlurEffect extends Effect {
  constructor() {
    super(
      'MotionBlurEffect',
      /* glsl */ `
      uniform vec2 uPan;
      uniform float uRadial;
      uniform float uMaxBlur;

      void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
        vec3 color = inputColor.rgb;
        vec2 delta = uPan + ( uv - 0.5 ) * uRadial;
        float lengthDelta = length( delta );
        if ( lengthDelta > uMaxBlur ) delta *= uMaxBlur / lengthDelta;

        if ( dot( delta, delta ) > 1e-10 ) {
          const int TAPS = 8;
          vec3 accumulated = color;
          for ( int i = 1; i <= TAPS; i++ ) {
            accumulated += texture2D( inputBuffer, uv - delta * ( float( i ) / float( TAPS ) ) ).rgb;
          }
          color = accumulated / float( TAPS + 1 );
        }

        outputColor = vec4( color, inputColor.a );
      }`,
      {
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map([
          ['uPan', new THREE.Uniform(new THREE.Vector2())],
          ['uRadial', new THREE.Uniform(0)],
          ['uMaxBlur', new THREE.Uniform(0.011)],
        ]),
      }
    );
  }
}

/**
 * Pre-tone-map exposure. ToneMappingEffect has no exposure control, so the
 * map's base exposure is multiplied in first. The value is read from
 * `renderer.toneMappingExposure` every frame, which keeps the lightning flash
 * kick and the map presets working untouched.
 */
class ExposureEffect extends Effect {
  constructor() {
    super(
      'ExposureEffect',
      /* glsl */ `
      uniform float uExposure;

      void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
        outputColor = vec4( inputColor.rgb * uExposure, inputColor.a );
      }`,
      {
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map([['uExposure', new THREE.Uniform(1)]]),
      }
    );
  }

  update(renderer) {
    this.uniforms.get('uExposure').value = renderer.toneMappingExposure ?? 1;
  }
}

/** Final lens pass: heat haze, boost smear, speed lines, fringe, tone, grain. */
class GradeEffect extends Effect {
  constructor() {
    super(
      'GradeEffect',
      /* glsl */ `
      uniform float uBoost;
      uniform float uTime;
      uniform vec4 uHeat[ 12 ];
      uniform int uHeatCount;
      uniform float uHeatStrength;
      uniform float uGrain;
      uniform float uFringe;
      uniform float uSpeedLines;
      uniform float uVignette;

      void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
        vec2 p = ( uv - 0.5 ) * 2.0;
        float radius = length( p );
        vec3 color = inputColor.rgb;

        // Volcanic heat haze: warp the image inside the projected lava channel.
        if ( uHeatStrength > 0.001 ) {
          float aspect = resolution.x / resolution.y;
          float heatMask = 0.0;
          for ( int i = 0; i < 12; i++ ) {
            if ( i >= uHeatCount ) break;
            vec4 source = uHeat[ i ];
            if ( source.w <= 0.001 ) continue;
            vec2 d = ( uv - source.xy ) * vec2( aspect, 1.0 );
            heatMask = max(
              heatMask,
              source.w * ( 1.0 - smoothstep( 0.1, 1.0, length( d ) / max( source.z, 0.001 ) ) )
            );
          }
          if ( heatMask > 0.002 ) {
            float t = uTime * 1.7;
            vec2 warp = vec2(
              sin( uv.y * 130.0 + t * 3.1 ) * sin( uv.x * 47.0 - t * 2.3 ),
              sin( uv.x * 110.0 + t * 2.7 ) * 0.6
            ) * 0.0032 * heatMask;
            color.r = texture2D( inputBuffer, uv + warp ).r;
            color.g = texture2D( inputBuffer, uv + warp * 0.5 ).g;
            color.b = texture2D( inputBuffer, uv - warp ).b;
          }
        }

        // Radial speed smear, centre sharp.
        if ( uBoost > 0.01 && uSpeedLines > 0.5 ) {
          vec2 smear = p * 0.008 * uBoost;
          vec3 accumulated = color;
          for ( int i = 1; i <= 4; i++ ) {
            accumulated += texture2D( inputBuffer, uv - smear * float( i ) ).rgb;
          }
          color = mix( color, accumulated / 5.0, smoothstep( 0.35, 1.05, radius ) * uBoost * 0.55 );
        }

        // Outer-frame speed streaks.
        if ( uBoost > 0.01 && uSpeedLines > 0.5 ) {
          float angle01 = atan( p.y, p.x ) / 6.2831853 + 0.5;
          float slot = floor( angle01 * 48.0 );
          float slotLocal = fract( angle01 * 48.0 );
          float slotSeed = fract( sin( slot * 91.733 ) * 43758.5453 );
          float thin = smoothstep( 0.44, 0.5, slotLocal ) * ( 1.0 - smoothstep( 0.5, 0.56, slotLocal ) );
          float travel = fract( radius * 1.6 - uTime * ( 1.4 + slotSeed * 1.2 ) + slotSeed * 7.0 );
          float streak = smoothstep( 0.0, 0.1, travel ) * ( 1.0 - smoothstep( 0.35, 0.85, travel ) );
          float outer = smoothstep( 0.6, 1.1, radius );
          color += vec3( 0.75, 0.9, 1.0 ) * thin * streak * outer * uBoost * 0.5;
        }

        // Corner fringing.
        float fringe = uFringe * ( 0.0009 + uBoost * 0.0022 ) * smoothstep( 0.25, 1.25, radius );
        vec2 axis = normalize( p + vec2( 1e-5 ) ) * fringe;
        color.r = texture2D( inputBuffer, uv + axis ).r;
        color.b = texture2D( inputBuffer, uv - axis ).b;

        // Split tone and contrast.
        float luma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
        color *= mix( vec3( 0.96, 1.0, 1.04 ), vec3( 1.04, 1.0, 0.96 ), smoothstep( 0.1, 0.8, luma ) );
        color = ( color - 0.5 ) * 1.03 + 0.5;

        // Vignette with the boost rim tint.
        float edge = smoothstep( 0.55, 1.3, radius ) * uVignette;
        color *= 1.0 - edge * ( 0.12 + uBoost * 0.42 );
        color += vec3( 0.10, 0.22, 0.35 ) * edge * uBoost * 0.3;

        // Animated grain weighted to mids and shadows.
        float grain = fract( sin( dot( uv * resolution + uTime * 60.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
        color += grain * 0.03 * ( 1.0 - smoothstep( 0.35, 0.95, luma ) ) * uGrain;

        outputColor = vec4( clamp( color, 0.0, 1.0 ), 1.0 );
      }`,
      {
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map([
          ['uBoost', new THREE.Uniform(0)],
          ['uTime', new THREE.Uniform(0)],
          ['uHeat', new THREE.Uniform(Array.from({ length: 12 }, () => new THREE.Vector4()))],
          ['uHeatCount', new THREE.Uniform(0)],
          ['uHeatStrength', new THREE.Uniform(0)],
          ['uGrain', new THREE.Uniform(1)],
          ['uFringe', new THREE.Uniform(1)],
          ['uSpeedLines', new THREE.Uniform(1)],
          ['uVignette', new THREE.Uniform(1)],
        ]),
      }
    );
  }
}

/** Diegetic visor modes, applied last like a camera sensor. */
class VisionEffect extends Effect {
  constructor() {
    super(
      'VisionEffect',
      /* glsl */ `
      uniform float uMode;
      uniform float uTime;

      float luma( vec3 c ) { return dot( c, vec3( 0.299, 0.587, 0.114 ) ); }

      void mainImage( const in vec4 inputColor, const in vec2 uv, out vec4 outputColor ) {
        vec3 color = inputColor.rgb;

        if ( uMode > 0.5 && uMode < 1.5 ) {
          float mx = max( max( color.r, color.g ), color.b );
          float mn = min( min( color.r, color.g ), color.b );
          float sat = mx > 1e-4 ? ( mx - mn ) / mx : 0.0;
          float whiteness = mx * ( 1.0 - sat );
          float heat = pow( clamp( whiteness, 0.0, 1.0 ), 2.2 );

          vec3 ramp = mix( vec3( 0.01, 0.02, 0.07 ), vec3( 0.35, 0.03, 0.16 ), smoothstep( 0.03, 0.22, heat ) );
          ramp = mix( ramp, vec3( 0.98, 0.55, 0.08 ), smoothstep( 0.22, 0.55, heat ) );
          ramp = mix( ramp, vec3( 1.0, 0.98, 0.94 ), smoothstep( 0.55, 0.85, heat ) );
          ramp += vec3( 0.35, 0.55, 0.9 ) * clamp( luma( color ), 0.0, 1.0 ) * 0.07;
          float noise = fract( sin( dot( uv * resolution + uTime * 37.0, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5;
          ramp += noise * 0.035;
          ramp *= 0.94 + 0.06 * sin( uv.y * resolution.y * 1.7 );
          color = ramp;
        } else if ( uMode > 1.5 ) {
          vec2 texel = 1.0 / resolution;
          float centre = luma( color );
          float dx = luma( texture2D( inputBuffer, uv + vec2( texel.x, 0.0 ) ).rgb )
                   - luma( texture2D( inputBuffer, uv - vec2( texel.x, 0.0 ) ).rgb );
          float dy = luma( texture2D( inputBuffer, uv + vec2( 0.0, texel.y ) ).rgb )
                   - luma( texture2D( inputBuffer, uv - vec2( 0.0, texel.y ) ).rgb );
          float edge = clamp( length( vec2( dx, dy ) ) * 4.5, 0.0, 1.0 );
          float glow = smoothstep( 0.12, 0.85, centre ) * 0.4;
          color = vec3( 0.03, 1.0, 0.34 ) * ( 0.05 + glow + edge * 1.25 );
        }

        outputColor = vec4( color, inputColor.a );
      }`,
      {
        blendFunction: BlendFunction.NORMAL,
        uniforms: new Map([
          ['uMode', new THREE.Uniform(0)],
          ['uTime', new THREE.Uniform(0)],
        ]),
      }
    );
  }
}

export { GradeEffect, MotionBlurEffect, ExposureEffect, VisionEffect };
