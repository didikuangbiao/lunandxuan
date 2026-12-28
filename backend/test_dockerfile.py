import ast, re, unittest
from pathlib import Path
root = Path(__file__).parent
class DockerfileTest(unittest.TestCase):
    def test_all_local_modules_copied_and_startup_checked(self):
        docker = (root/"Dockerfile").read_text()
        copied = set(re.findall(r"[\w]+\.py", docker))
        local = {p.stem for p in root.glob("*.py") if not p.name.startswith("test_")}
        imported=set()
        for p in root.glob("*.py"):
            if p.name.startswith("test_"): continue
            for n in ast.walk(ast.parse(p.read_text())):
                if isinstance(n, ast.Import):
                    imported.update(a.name.split(".")[0] for a in n.names)
                elif isinstance(n, ast.ImportFrom) and n.module:
                    imported.add(n.module.split(".")[0])
        self.assertTrue((imported & local) <= {c[:-3] for c in copied}, imported & local)
        self.assertIn("import main, manage, idempotent", docker)  # api + backup entrypoints
if __name__=="__main__": unittest.main()
