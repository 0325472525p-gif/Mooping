# MOOPING cloud build

This Docker build serves the editor and conversion API from one origin. It uses Blender 5.2.2 and Sollumz 2.9.1. The Docker context excludes the user's sample models and local converter wheels.

Set `PORT` from the host. Generate a public domain so `RAILWAY_PUBLIC_DOMAIN` is set. The app then binds to `0.0.0.0` and allows that hostname and HTTPS origin.

Before public release, validate the Linux converter with a non-private test asset and add access controls and request limits appropriate for the chosen hosting plan. The current local Windows conversion test does not prove the Linux container build or game compatibility.
