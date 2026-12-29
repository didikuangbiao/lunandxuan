import unittest, test_push
class Theme(unittest.TestCase):
    setUp=test_push.Push.setUp; restore=test_push.Push.restore; subscribe=test_push.Push.subscribe
    def test_independent_sync(self):
        a,b=self.a,self.b
        self.assertEqual(a.get("/api/state").json()["chatTheme"]["theme"],"A")
        self.assertEqual(a.put("/api/chat/theme",json={"theme":"E"}).status_code,200)
        self.assertEqual(a.get("/api/state").json()["chatTheme"]["theme"],"E")
        self.assertEqual(b.get("/api/state").json()["chatTheme"]["theme"],"A")
        self.assertNotIn("chat_theme",str(a.get("/api/state").json()["users"]))
        self.assertEqual(a.put("/api/chat/theme",json={"theme":"Z"}).status_code,400)
        rev=a.get("/api/state").json()["chatTheme"]["rev"]
        a.put("/api/chat/theme",json={"theme":"F","uid":2})
        self.assertGreater(a.get("/api/state").json()["chatTheme"]["rev"],rev)
        self.assertEqual(b.get("/api/state").json()["chatTheme"]["theme"],"A")
if __name__=="__main__": unittest.main()
