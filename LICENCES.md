# What Model Shop is built on, and what each licence allows

Model Shop's own code is under the [MIT licence](LICENSE). It calls and includes work by others, and some of that is not free to use in a business. Read this before you sell something made with it. It was put together on 26 December 2026. No person has gone through it yet, and no lawyer. Check the parts that matter to you.

How each was looked up:

- **The licence file in the project's own repository:** TRELLIS and TRELLIS.2, nvdiffrast, nvdiffrec, mip-splatting, DINOv2 and DINOv3, BiRefNet, Hunyuan3D-2.1, Real-ESRGAN, rembg, U²-Net, Z-Image, CLIP, CuMesh, FlexGEMM, utils3d, CGAL and the fonts. For the long ones the parts on use, territory and distribution were read, not every clause.
- **What the package says about itself:** the npm and Python packages.
- **Second hand:** FLUX.1 [dev], from [a published copy of its licence](https://scancode-licensedb.aboutcode.org/flux-1-nc.html). For most models the weights were taken to have the licence of their code. Anthropic's terms were not read for this page.

What it comes to:

- **On the buildings side, nothing was found that forbids paid use.** That covers reading a drawing, correcting it, every download and the imagined look. The [container](README.md#in-one-container) is a build of that side alone.
- **On the objects side, some parts do.** Turning a photo into a 3D model runs on two NVIDIA libraries that are for research and evaluation only, and one of its models may not be used in the EU, the UK or South Korea.

`tools/check_licences.py` runs on every change. It reads the licence of every package installed for the app and its tools, and fails on one that is not on its list. It also fails when something the code names is missing from the tables below, or when a part of the buildings side says No.

"No" means no paid use. "Yes, if" names the condition most likely to matter; each licence has others, such as keeping its notice.

## Buildings

| Part | What it does here | Licence | Paid use |
|---|---|---|---|
| npm packages (`package.json`) | The app: [Next.js](https://nextjs.org), [React](https://react.dev), [three.js](https://threejs.org) and what they need | MIT, Apache 2.0, ISC, BSD, Boost, CC BY 4.0, and LGPL 3 for libvips, which Next.js uses to resize pictures | Yes |
| Python packages of `tools/read_drawing.py` | The drawing reader: [pdfplumber](https://github.com/jsvine/pdfplumber), [ezdxf](https://github.com/mozman/ezdxf), ReportLab, Pillow, Shapely, [RapidOCR](https://github.com/RapidAI/RapidOCR) with ONNX Runtime and OpenCV, Anthropic's SDK and what they need | MIT, BSD, Apache 2.0, PSF | Yes |
| [Pyodide](https://github.com/pyodide/pyodide) 314.0.8 (`pyodide`), with Python itself | Runs the drawing reader in a browser tab, in the public copy only | MPL 2.0 for Pyodide, PSF for Python | Yes, if a change to Pyodide's own files is shared |
| Python packages of `tools/in_browser/files.json`: `numpy`, `shapely`, `pillow`, `cryptography`, `cffi`, `pycparser`, `six`, `charset_normalizer`, `pdfplumber`, `pdfminer_six`, `pypdfium2`, `fonttools`, `pyparsing`, `typing_extensions`, `ezdxf`, `reportlab` | The reader's packages, built for the browser and served by the public copy | MIT, BSD, Apache 2.0, MIT-CMU, PSF. GEOS, inside shapely, is LGPL 2.1. One font inside reportlab, DarkGarden, is GPL 2 or later; nothing here uses it | Yes, if anyone you give it to can swap GEOS for their own version |
| PP-OCRv6 models, small ([PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)), inside the RapidOCR package | Recognise the words of a drawing whose text is shapes | Apache 2.0, by the package's own licence; PaddleOCR's repository says the same | Yes |
| [IfcOpenShell](https://ifcopenshell.org) (`tools/to_ifc.py`) | Writes the `.ifc` file | LGPL 3 | Yes, if anyone you give it to can swap that library for their own version |
| [IfcTester](https://docs.ifcopenshell.org/ifctester.html) (`tools/check_ids.py`) | Checks an `.ifc` file against a buyer's IDS file | LGPL 3 | Yes, if anyone you give it to can swap that library for their own version |
| [Nice3point.Revit.Api](https://github.com/Nice3point/RevitApi) (`Nice3point.Revit.Api.RevitAPI`, `Nice3point.Revit.Api.RevitAPIUI`) | Tell the compiler what Revit offers when the add-in is built | MIT for the packages; the files inside are Autodesk's. They are read while building and are not in the add-in, which uses those of the Revit it runs in | Yes, with your own Revit |
| CGAL, inside IfcOpenShell's package | Nothing: three geometry add-ons that `tools/to_ifc.py` never loads | GPL 3 for the parts used there | Yes, if you leave it out of what you hand to others. The container leaves it out |
| [Claude](https://platform.claude.com/docs/en/about-claude/models/overview) | Reads a drawing, when AI is used | [Anthropic's commercial terms](https://www.anthropic.com/legal/commercial-terms). A service, not in the code | Read its terms |
| [FLUX.2 [klein] 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (`black-forest-labs/FLUX.2-klein-4B`), by Black Forest Labs, and Intel's smaller form of it (`OpenVINO/FLUX.2-klein-4B-int4-ov`) | Paints rooms for the imagined look, on your computer or on Modal | Apache 2.0, code and weights. The larger FLUX.2 [klein] 9B is for non-commercial use, and is not used here | Yes |
| [OpenVINO](https://github.com/openvinotoolkit/openvino) with GenAI and Tokenizers (`tools/paint_here.py`) | Runs that model without a graphics card | Apache 2.0 | Yes |
| [agentic-web runtime](https://github.com/cognizant-ai-labs/agentic-web) (`public/runtime`) | The assistant | Apache 2.0, kept in `public/runtime/LICENSE.txt` | Yes |
| [cursor-swarm.js](https://github.com/ZhengLinLei/cursor-swarm.js) (`lib/cursor-swarm.js`), by ZhengLinLei | The cursors that draw How it works | MIT, kept at the top of the file | Yes |
| [Draco](https://github.com/google/draco) (`public/draco`), as three.js ships it | Opens captures of a building that were packed with it | Apache 2.0, kept in `public/draco/LICENSE.txt` | Yes |
| The surfaces inside a building: boards, tiles, brick, carpet and the rest | Seen while walking, and packed into the `.glb` | Drawn by this app's own code (`app/components/Surfaces.tsx`), no picture of anyone's: MIT, with this repository | Yes |
| `Instrument_Serif`, `IBM_Plex_Sans` and `IBM_Plex_Mono`, from Google Fonts | The letters on the pages | SIL Open Font License 1.1 | Yes, if the fonts are not sold by themselves |
| `clinic.json`, `clinic-drawing`, `clinic-drawing-2`, and the drawings in `benchmark/` | The demo building and test drawings, all made up for this project | MIT, with this repository | Yes |
| `clinic-look` | The rooms of the demo clinic, painted over by FLUX.2 [klein] 4B from the app's own pictures of them | MIT, with this repository; the model is Apache 2.0 | Yes |
| `meeting-plain.jpg` | A room of the demo clinic, seen in the app | MIT, with this repository | Yes |
| `meeting-imagined.jpg` | The same room, painted over by FLUX.2 [klein] 4B from the app's own picture | MIT, with this repository; the model is Apache 2.0 | Yes |
| [Medical-Dental Clinic](https://github.com/buildingsmart-community/Community-Sample-Test-Files) (`benchmark/real/medical-clinic.json`), from BSI (2020) "Medical-Dental Test Files", buildingSMART International | Where the walls, doors and windows of a real clinic are, taken out of its designers' own model. We changed the form, not the places | CC BY 4.0 | Yes, if you name the source and say what you changed |
| [Uniclass](https://uniclass.thenbs.com), 21 of its codes with their names (`lib/codes.ts`, `codes.ids`) | Codes for walls, doors, windows, slabs and rooms | [CC BY-ND 4.0](https://www.thenbs.com/knowledge/what-is-uniclass), by NBS | Yes, if you name it and change none of its codes |
| OmniClass | Only its name: you type the codes yourself | None of its text is here. CSI, who own it, license it to makers of software | Yes |
| `mug.jpg` | The sample photo: ["Bucharest mug (Unsplash)"](https://commons.wikimedia.org/wiki/File:Bucharest_mug_(Unsplash).jpg) by Alexandru Stavrică | CC0 | Yes |

The clinic is ours, so nobody's office is shown. The office drawings the scores come from belong to someone else and are not in this repository.

## Objects

| Part | What it does here | Licence | Paid use |
|---|---|---|---|
| [TRELLIS.2](https://github.com/microsoft/TRELLIS.2) (`microsoft/TRELLIS.2`, `microsoft/TRELLIS.2-4B`) | Photo to 3D | MIT, code and weights | Yes, but not with the next two |
| [nvdiffrast](https://github.com/NVlabs/nvdiffrast) (`NVlabs/nvdiffrast`) | Draws the textures in both TRELLIS apps | [NVIDIA Source Code License](https://github.com/NVlabs/nvdiffrast/blob/v0.4.0/LICENSE.txt), 3.3: research or evaluation only | No |
| [nvdiffrec](https://github.com/JeffreyXiang/nvdiffrec) (`JeffreyXiang/nvdiffrec`) | Lighting and materials in TRELLIS.2 | [NVIDIA Source Code License](https://github.com/NVlabs/nvdiffrec/blob/main/LICENSE.txt), 3.3: research or evaluation only | No |
| [DINOv3](https://github.com/facebookresearch/dinov3) (`facebook/dinov3-vitl16-pretrain-lvd1689m`) | Reads the photo for TRELLIS.2 | [DINOv3 License](https://github.com/facebookresearch/dinov3/blob/main/LICENSE.md) | Yes, if it is not for military, nuclear or weapons work |
| [BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (`ZhengPeng7/BiRefNet`) | Cuts the background away for TRELLIS.2 | MIT | Yes |
| `JeffreyXiang/CuMesh`, `JeffreyXiang/FlexGEMM`, `EasternJournalist/utils3d` | Mesh and number helpers of the TRELLIS apps | MIT | Yes |
| [TRELLIS v1](https://github.com/microsoft/TRELLIS) (`microsoft/TRELLIS`, `microsoft/TRELLIS-image-large`, its author's `JeffreyXiang/TRELLIS-image-large`, and `microsoft/TRELLIS-text-xlarge`) | Photo to 3D, for comparison | MIT, but it needs nvdiffrast and the next one | Yes, but not with those |
| [mip-splatting](https://github.com/autonomousvision/mip-splatting) (`autonomousvision/mip-splatting`) | Draws the soft first version of a TRELLIS v1 model | [Gaussian-Splatting License](https://github.com/autonomousvision/mip-splatting/blob/main/LICENSE.md): research or evaluation only | No |
| [DINOv2](https://github.com/facebookresearch/dinov2) (`facebook/dinov2-giant`) | Reads the photo for TRELLIS v1 and Hunyuan3D-2.1 | Apache 2.0 | Yes |
| [CLIP](https://github.com/openai/CLIP) (`openai/clip-vit-large-patch14`) | Reads the words for TRELLIS v1's words-to-3D model, which the app does not call | MIT, for the code; the weights' own page names none | Ask first |
| [Hunyuan3D-2.1](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1) (`Tencent-Hunyuan/Hunyuan3D-2.1`, `tencent/Hunyuan3D-2.1`) | Photo to 3D, for comparison | [Tencent's community licence](https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1/blob/main/LICENSE) | No in the EU, the UK and South Korea, where neither it nor what it makes may be used. Elsewhere yes, up to a million users a month |
| [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN) (`xinntao/Real-ESRGAN`) | Sharpens Hunyuan3D-2.1's textures | BSD 3-Clause | Yes |
| [rembg](https://github.com/danielgatis/rembg) with [U²-Net](https://github.com/xuebinqin/U-2-Net) | Cuts the background away for TRELLIS v1 and Hunyuan3D-2.1 | MIT and Apache 2.0 | Yes |
| [Z-Image Turbo](https://github.com/Tongyi-MAI/Z-Image) (`Tongyi-MAI/Z-Image-Turbo`) | Words to a picture, the default | Apache 2.0 | Yes |
| [FLUX.1 [dev]](https://bfl.ai/legal/non-commercial-license-terms) (`black-forest-labs/flux.1-dev`) | Words to a picture, the second choice | FLUX.1 [dev] Non-Commercial License. NVIDIA's free hosted copy is [a trial](https://forums.developer.nvidia.com/t/nvidia-nim-faq/300317) besides | No. The pictures it makes may be used |
| `pymeshlab`, `bpy`, `igraph`, `plyfile` | Mesh helpers in the GPU apps | GPL | Yes, if you give anyone the GPU app itself, its source goes with it |
| `pymeshfix` | Mends holes in TRELLIS v1's meshes | AGPL 3 in the package's own listing | Yes, if the people who use your GPU app over a network can have its source |
| `easydict` | A helper in both TRELLIS apps | LGPL 3 | Yes |
| `torch`, `torchvision`, `xformers`, `kaolin`, `flash_attn`, `spconv-cu120`, `transformers`, `diffusers`, `accelerate`, `pytorch-lightning`, `huggingface-hub`, `huggingface_hub`, `safetensors`, `timm`, `kornia`, `torchdiffeq`, `einops`, `onnxruntime`, `rembg`, `basicsr`, `realesrgan` | Running the models | BSD, Apache 2.0 or MIT. kaolin's own `non_commercial` folder is research only, and is not loaded unless asked for | Yes |
| `numpy`, `scipy`, `pandas`, `scikit-image`, `opencv-python`, `opencv-python-headless`, `imageio`, `imageio-ffmpeg`, `pillow`, `matplotlib`, `trimesh`, `pygltflib`, `xatlas`, `open3d`, `pyvista`, `pythreejs`, `omegaconf`, `pyyaml`, `tqdm`, `zstandard`, `ninja`, `pybind11`, `wheel`, `setuptools`, `fastapi` | Numbers, pictures, meshes, building and serving | BSD, MIT, Apache 2.0, MPL 2.0 or PSF | Yes |
| `mug.glb` | The sample model, made with TRELLIS.2 from `mug.jpg` | MIT, with this repository | Yes |
| The chair in the README's pictures: ["Carved wooden chair (2), Williamson Art Gallery"](https://commons.wikimedia.org/wiki/File:Carved_wooden_chair_(2),_Williamson_Art_Gallery.jpg) by Reptonix | A sample photo | CC BY 3.0 | Yes, if its maker is named |

What these packages install in their turn has not been listed for the GPU apps: they are built on Modal, not here.

## If you want to sell what you build

Use the container, or build with `NEXT_PUBLIC_OBJECTS=off`. That copy has no Objects page, its two routes that make pictures and models answer "not found", and none of the parts marked No is in it or called by it. For objects, ask NVIDIA for a commercial licence to nvdiffrast and nvdiffrec, or use another model.
