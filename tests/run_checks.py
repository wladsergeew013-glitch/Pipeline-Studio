"""Model and HTTP checks; add --browser for the Chromium UI suite."""
from pathlib import Path
import os,subprocess,sys
B=Path(__file__).resolve().parents[1]
test_env={**os.environ,'STUDIO_PYTHON':sys.executable}
(B/'qa').mkdir(exist_ok=True)
subprocess.run([sys.executable,'build_portable.py'],cwd=B,check=True)
for name in ('test_v02.js','test_v05.js','test_v07.js','test_v072.js','test_v073.js','test_v074.js','test_v075.js','test_v076.js','test_workflows.js','test_adaptive_views.js','test_scoped_symmetry.js','test_symmetry_obstacles.js','test_interaction_safety.js','test_pipeline_spacing.js','test_shared_symmetry.js','test_paired_routes.js','test_review_regressions.js','test_reliability_app.js','test_reliability_core.js','test_review_0721.js','test_native_open_order.js'):
    subprocess.run(['node',str(B/'tests'/name)],cwd=B,check=True)
subprocess.run(['node',str(B/'tests/test_working_document.js')],cwd=B,check=True)
subprocess.run(['node',str(B/'tests/test_block_sdk.js')],cwd=B,check=True)
subprocess.run([sys.executable,str(B/'tests/test_server.py')],cwd=B,check=True)
subprocess.run([sys.executable,str(B/'tests/test_review_server.py')],cwd=B,check=True)
subprocess.run([sys.executable,str(B/'tests/test_local.py')],cwd=B,check=True)
subprocess.run([sys.executable,str(B/'tests/test_release_metadata.py')],cwd=B,check=True)
subprocess.run(['node',str(B/'tests/test_desktop_files.js')],cwd=B,check=True)
subprocess.run(['node',str(B/'tests/test_editor_origin.js')],cwd=B,check=True)
subprocess.run(['node',str(B/'tests/test_office_viewer.js')],cwd=B,check=True)
if '--browser' in sys.argv:
    subprocess.run(['node',str(B/'tests/browser_drawio.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_review_0721.js')],cwd=B,check=True,env=test_env)
    subprocess.run(['node',str(B/'tests/browser_reliability_server.js')],cwd=B,check=True,env=test_env)
    subprocess.run(['node',str(B/'tests/browser_reliability.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_review_regressions.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_legacy_notes.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_v072.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_labels_tasks.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_copy_between_sheets.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_blocks_sdk.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_v073.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_v074.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_v075.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_v076.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_workflows.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_status_capsules.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_view_anchors.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_adaptive_views.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_zoom_and_drag.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_symmetry_lab.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_interaction_sequences.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_render_spacing.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_shared_symmetry.js')],cwd=B,check=True)
if '--materials' in sys.argv:
    subprocess.run([sys.executable,str(B/'tests/make_material_samples.py')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_materials.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_source_editor.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_local_materials.js')],cwd=B,check=True,env=test_env)
if '--desktop' in sys.argv:
    subprocess.run(['node',str(B/'tests/browser_drawio.js'),'--desktop'],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_review_desktop.js')],cwd=B,check=True)
    subprocess.run(['node',str(B/'tests/browser_desktop.js')],cwd=B,check=True)
    if sys.platform == 'win32':
        subprocess.run(['node',str(B/'tests/browser_portable_transfer.js')],cwd=B,check=True,env=test_env)
print('All requested checks passed.')
