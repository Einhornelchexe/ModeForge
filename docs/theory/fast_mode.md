# Fast Mode Theory Notes

Fast Mode uses paraxial ABCD matrices and Gaussian q-parameter propagation.

The ray vector convention is:

```text
[ y, theta ]^T
```

Sequential components compose as:

```text
M_total = M_n ... M_2 M_1
```

The Gaussian q parameter transforms as:

```text
q_out = (A q_in + B) / (C q_in + D)
```

The current implementation covers free space, thin lenses, slabs, thick spherical lenses, and ordered spherical surface stacks in the paraxial approximation. Aberrations, coating phase, diffraction, and non-paraxial effects are out of scope for Fast Mode.

For a plane-parallel slab in air, the physical component length remains `thicknessMm`, while the ABCD propagation term uses the reduced thickness `thicknessMm / refractiveIndex`.


## Sampling and Sign Notes (S16)

1. `zGridMm`/`envelope` sample at COMPONENT BOUNDARIES only. A waist inside a long free-space span does not appear as an array entry; the analytic exit-space waist is reported in `waists[]`, and plotting consumers should subdivide free-space spans (the web app densifies them before calling the core). This keeps the core result exact and small.
2. The aperture-margin check uses the larger of the entry and exit beam radius of a component, so entry-side clipping of a beam that focuses inside the component is caught.
3. `frontFocalLengthMm` and `backFocalLengthMm` are z-COORDINATES of the focal points relative to the front/back vertex (matrix convention D/C and -A/C): for a positive lens the front focal length is NEGATIVE (focus lies before the front vertex). Consumers expecting unsigned "focal distances" must take the absolute value.

## Aperture Planes and the Refractive Index

`simulateBeamline` composes one matrix per component and reads the beam radius at component boundaries only, where the beam is in air, so the radius formula never needed a refractive index. Inside glass that shortcut is wrong: in the real-angle convention the q parameter carries the local wavelength `lambda_0 / n`, so the radius must be read as `w^2 = -M^2 * lambda_0 / (pi * n * Im(1/q))`. Without the local `n` a radius inside a medium comes out too large by `sqrt(n)` (n = 1.5: +22.5 %) and the aperture margin correspondingly too small. `walkAperturePlanes` therefore repeats the propagation surface by surface (surface matrices with `d = n_before / n_after` and physical thicknesses) and evaluates every radius with the index of the medium the plane sits in; `radiusFromQ` takes the index as a fourth argument that defaults to 1, so every boundary read in air is unchanged. Reported are only planes with a DECLARED clear aperture: the entry and exit plane of a component that carries one, plus every surface that carries one (a slab is treated as its two plane surfaces). A free-space span declares no aperture and produces no plane. Planes between two surfaces of the same medium are not sampled, so a focus inside a thick element is caught at its surfaces but not in between.
